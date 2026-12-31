-- NFC Shop · อัปเดต 21: แจ้งเตือนแม้ปิดแอป (Web Push) · รันซ้ำได้ ไม่ลบข้อมูล · ต้องรันอัปเดต 16 มาก่อน
-- ใช้ส่วนเสริม pg_net ของ Supabase (ให้ฐานข้อมูลเรียกเว็บได้) ถ้าเปิดอยู่แล้วจะไม่เปลี่ยนอะไร
-- นอกจากนั้นสร้างเฉพาะของที่ชื่อขึ้นต้นด้วย nfc_ · กุญแจส่งแจ้งเตือนถูกสุ่มในฐานข้อมูลเอง ไม่ต้องตั้งค่าอะไรเพิ่ม
create extension if not exists pg_net with schema extensions;

-- กุญแจ (แถวเดียว) และเครื่องที่เปิดแจ้งเตือนไว้: ไม่มี policy = แอปอ่านตรงๆ ไม่ได้ ใช้ผ่าน function เท่านั้น
create table if not exists public.nfc_push_config (
  id          boolean primary key default true check (id),
  url         text not null,
  private_key text not null,
  public_key  text,
  asked_at    timestamptz
);
create table if not exists public.nfc_push_subs (
  endpoint   text primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  updated_at timestamptz not null default now()
);
create index if not exists nfc_push_subs_user_idx on public.nfc_push_subs (user_id, updated_at desc);
alter table public.nfc_push_config enable row level security;
alter table public.nfc_push_subs   enable row level security;
revoke all on public.nfc_push_config, public.nfc_push_subs from public, anon, authenticated;

insert into public.nfc_push_config(url, private_key)
values ('https://nfc-shop-sigma.vercel.app/api/push',
  rtrim(translate(encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text || gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'base64'), '+/', '-_'), '='))
on conflict (id) do nothing;

-- ให้ตัวส่งคำนวณกุญแจสาธารณะ แล้วส่งกลับมาทาง nfc_push_set_public
create or replace function public.nfc_push_init()
returns void language plpgsql security definer set search_path = public as $$
declare c public.nfc_push_config;
begin
  update nfc_push_config set asked_at = now()
    where public_key is null and (asked_at is null or asked_at < now() - interval '10 seconds') returning * into c;
  if found then
    perform net.http_post(url := c.url, body := jsonb_build_object('init', true, 'key', c.private_key), timeout_milliseconds := 20000);
  end if;
end $$;

create or replace function public.nfc_push_set_public(p_key text, p_public text)
returns void language sql security definer set search_path = public as $$
  update nfc_push_config set public_key = p_public where private_key = p_key and public_key is null;
$$;

-- แอปขอกุญแจสาธารณะ (null = ยังเตรียมไม่เสร็จ ลองใหม่อีกครู่)
create or replace function public.nfc_push_key()
returns text language plpgsql security definer set search_path = public as $$
declare k text;
begin
  select public_key into k from nfc_push_config;
  if k is null then perform nfc_push_init(); end if;
  return k;
end $$;

-- เครื่องนี้เปิดแจ้งเตือน: ผูกกับบัญชีที่เข้าระบบอยู่ (เปลี่ยนบัญชีในเครื่องเดิม → ย้ายไปบัญชีใหม่) เก็บไม่เกิน 10 เครื่องล่าสุดต่อคน
create or replace function public.nfc_push_save(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_AUTH'; end if;
  if p_endpoint !~ '^https://(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/'
     or length(p_endpoint) > 1000 or length(p_p256dh) > 120 or length(p_auth) > 60 then raise exception 'BAD_SUB'; end if;
  insert into nfc_push_subs(endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now();
  delete from nfc_push_subs where user_id = auth.uid() and endpoint not in
    (select endpoint from nfc_push_subs where user_id = auth.uid() order by updated_at desc limit 10);
end $$;

-- เอาเครื่องออก (ออกจากระบบ หรือเครื่องเลิกรับแจ้งเตือน): ต้องรู้รหัสลับของเครื่องนั้น
create or replace function public.nfc_push_gone(p_endpoint text, p_auth text)
returns void language sql security definer set search_path = public as $$
  delete from nfc_push_subs where endpoint = p_endpoint and auth = p_auth;
$$;

-- ส่งถึงทุกเครื่องของคนหนึ่งคน (p_device = รหัสตัวตนใน nfc_accounts) · ไม่ส่งถึงคนที่เป็นคนกดเอง
create or replace function public.nfc_push_send(p_device text, p_msg jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare c public.nfc_push_config; v_user uuid; v_subs jsonb;
begin
  select user_id into v_user from nfc_accounts where device_id = p_device;
  if v_user is null or v_user = auth.uid() then return; end if;
  select jsonb_agg(jsonb_build_object('e', endpoint, 'p', p256dh, 'a', auth)) into v_subs from nfc_push_subs where user_id = v_user;
  if v_subs is null then return; end if;
  select * into c from nfc_push_config;
  if c.public_key is null then return; end if;
  perform net.http_post(url := c.url, body := jsonb_build_object('key', c.private_key, 'subs', v_subs, 'msg', p_msg), timeout_milliseconds := 15000);
end $$;

-- ทำงานตอนจบรายการ (deferred) และดูสถานะล่าสุด: เก็บเงินอัตโนมัติผ่าน "เรียกเก็บเงิน" ไป "จ่ายแล้ว" ทันที จะเตือนครั้งเดียว
-- แจ้งเตือนพลาดต้องไม่ทำให้สั่งของ/จ่ายเงินพัง จึงดักข้อผิดพลาดไว้ทั้งหมด
create or replace function public.nfc_push_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o public.nfc_orders; t public.nfc_topup_requests;
  v_shop text; v_seller text; v_buyer text; v_name text; v_amt text; v_title text; v_body text; v_items text;
begin
  if auth.uid() is null then return null; end if;   -- แก้ข้อมูลจาก SQL Editor ไม่ต้องเตือน
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  v_shop := new.shop;
  select device_id into v_seller from nfc_accounts where 'S' || upper(left(replace(device_id, '-', ''), 7)) = v_shop;
  select name into v_name from nfc_shops where code = v_shop;
  v_name := coalesce(v_name, v_shop);

  if tg_table_name = 'nfc_orders' then
    select * into o from nfc_orders where id = new.id;
    if not found or o.status <> new.status then return null; end if;
    v_buyer := substr(o.buyer_id, 7);   -- 'buyer:' || device_id
    v_amt := to_char(o.total, 'FM999,999,999');
    -- ถึงคนขาย
    if tg_op = 'INSERT' and o.status = 'ordered' then
      select string_agg((i->>'name') || '×' || (i->>'qty'), ', ') into v_items from jsonb_array_elements(o.items) i;
      v_title := '🛎 ออเดอร์ใหม่!'; v_body := o.buyer_name || ': ' || coalesce(v_items, '');
    elsif o.status = 'billing' then
      v_title := '🧾 เรียกเก็บเงิน'; v_body := o.buyer_name || ' เรียกเก็บเงิน ' || v_amt || ' ฿';
    elsif o.status = 'paid' then
      v_title := '✅ รับเงินอัตโนมัติแล้ว'; v_body := 'รับเงิน ' || v_amt || ' ฿ จาก ' || o.buyer_name || ' (#' || o.id || ') เข้าร้านแล้ว';
    elsif o.status = 'cancelled' then
      v_title := '✖️ ออเดอร์ถูกยกเลิก'; v_body := 'ออเดอร์ #' || o.id || ' ของ ' || o.buyer_name || ' ถูกยกเลิกแล้ว ไม่ต้องทำ';
    end if;
    if v_title is not null then
      perform nfc_push_send(v_seller, jsonb_build_object('title', v_title, 'body', left(v_body, 200), 'role', 'seller', 'tab', 'incoming', 'shop', v_shop, 'key', 'o' || o.id || '-' || o.status || '-s'));
    end if;
    -- ถึงคนซื้อ
    v_title := null;
    if o.status = 'served' then
      v_title := '🍽 อาหารมาแล้ว!';
      v_body := 'ออเดอร์ #' || o.id || ' ที่ ' || v_name || ' มาแล้ว! ' || case when to_jsonb(o)->>'served_at' is not null then 'เก็บเงินอัตโนมัติใน 2 นาที' else 'กด “เรียกเก็บเงิน” ได้เลย' end;
    elsif o.status = 'paid' then
      v_title := '✅ จ่ายเงินแล้ว'; v_body := 'จ่ายเงินออเดอร์ #' || o.id || ' ที่ ' || v_name || ' แล้ว ขอบคุณค่ะ';
    elsif o.status = 'cancelled' then
      v_title := '✖️ ออเดอร์ถูกยกเลิก'; v_body := 'ร้านยกเลิกออเดอร์ #' || o.id || ' ที่ ' || v_name;
    end if;
    if v_title is not null then
      perform nfc_push_send(v_buyer, jsonb_build_object('title', v_title, 'body', left(v_body, 200), 'role', 'buyer', 'tab', 'myorders', 'shop', v_shop, 'key', 'o' || o.id || '-' || o.status || '-b'));
    end if;

  else   -- nfc_topup_requests: งานแลกเงิน
    select * into t from nfc_topup_requests where id = new.id;
    if not found or t.status <> new.status then return null; end if;
    v_buyer := substr(t.wallet_id, 7);
    if tg_op = 'INSERT' and t.status = 'pending' then
      perform nfc_push_send(v_seller, jsonb_build_object('title', '💪 มีงานส่งตรวจ', 'body', left(t.buyer_name || ' ทำงานเสร็จ: ' || coalesce(t.note, ''), 200), 'role', 'seller', 'tab', 'incoming', 'shop', v_shop, 'key', 't' || t.id || '-pending'));
    elsif t.status = 'approved' then
      perform nfc_push_send(v_buyer, jsonb_build_object('title', '🎉 ได้ค่าจ้างแล้ว!', 'body', 'ได้ค่าจ้าง ' || to_char(t.amount, 'FM999,999,999') || ' ฿ แล้ว! เก่งมาก', 'role', 'buyer', 'tab', 'wallet', 'shop', v_shop, 'key', 't' || t.id || '-approved'));
    elsif t.status = 'rejected' then
      perform nfc_push_send(v_buyer, jsonb_build_object('title', '💪 ลองอีกทีนะ', 'body', 'คนขายบอกว่างานยังไม่เสร็จ ลองทำอีกทีนะ 💪', 'role', 'buyer', 'tab', 'wallet', 'shop', v_shop, 'key', 't' || t.id || '-rejected'));
    end if;
  end if;
  return null;
exception when others then
  raise warning 'nfc_push_event: %', sqlerrm;
  return null;
end $$;

drop trigger if exists nfc_orders_push on public.nfc_orders;
create constraint trigger nfc_orders_push after insert or update of status on public.nfc_orders
  deferrable initially deferred for each row execute function public.nfc_push_event();
drop trigger if exists nfc_topups_push on public.nfc_topup_requests;
create constraint trigger nfc_topups_push after insert or update of status on public.nfc_topup_requests
  deferrable initially deferred for each row execute function public.nfc_push_event();

revoke execute on function public.nfc_push_init(), public.nfc_push_send(text, jsonb), public.nfc_push_event(), public.nfc_push_key(),
  public.nfc_push_save(text, text, text), public.nfc_push_set_public(text, text), public.nfc_push_gone(text, text) from public, anon, authenticated;
grant execute on function public.nfc_push_key(), public.nfc_push_save(text, text, text) to authenticated;
-- สองตัวนี้ตัวส่งบน Vercel เรียก ต้องรู้รหัสลับจึงมีผล
grant execute on function public.nfc_push_set_public(text, text), public.nfc_push_gone(text, text) to anon, authenticated;

notify pgrst, 'reload schema';
select public.nfc_push_init();
