-- NFC Shop · อัปเดต 25: เปิดให้คนสมัครได้ โดยแต่ละคนแก้ได้เฉพาะร้านตัวเอง และเห็นเฉพาะเงินกับออเดอร์ที่เกี่ยวกับตัวเอง
-- รันซ้ำได้ ไม่ลบข้อมูล · แตะเฉพาะตาราง nfc_ และที่เก็บรูป nfc-images · รวมอัปเดต 16 และ 17 ไว้แล้ว (เคยรันหรือยังก็รันไฟล์นี้ได้)
-- ต้องเคยรันถึงอัปเดต 20 มาก่อน · หลังรันแล้วอย่ากลับไปรันไฟล์เลขต่ำกว่านี้ซ้ำ เพราะกฎเก่าจะกลับมา
-- ผลที่แสดงท้ายไฟล์คือผลตรวจ: ทุกแถวควรขึ้น ✅
begin;

/* ---------- 1) บัญชี: 1 อีเมล = 1 คน = 1 ร้าน = 1 Wallet (จากอัปเดต 16) ---------- */
create table if not exists public.nfc_accounts (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  device_id  text not null unique,          -- รหัสตัวตนที่ใช้ทำรหัสร้าน (S…) และ Wallet (buyer:…)
  name       text,
  avatar     text,
  created_at timestamptz not null default now()
);
alter table public.nfc_accounts enable row level security;
drop policy if exists nfc_accounts_own on public.nfc_accounts;
create policy nfc_accounts_own on public.nfc_accounts for select to authenticated using (user_id = auth.uid());

-- รหัสร้านจากรหัสตัวตน (ต้องตรงกับ mySellerShop ใน pos.js)
create or replace function public.nfc_shop_code(p_device text)
returns text language sql immutable set search_path = public as $$
  select 'S' || upper(left(replace(p_device, '-', ''), 7));
$$;
-- ตัวตน / ร้าน / Wallet ของคนที่เข้าระบบอยู่ (ยังไม่มีบัญชี NFC = null = ไม่มีสิทธิ์อะไร)
create or replace function public.nfc_my_shop()
returns text language sql stable security definer set search_path = public as $$
  select nfc_shop_code(device_id) from nfc_accounts where user_id = auth.uid();
$$;
create or replace function public.nfc_my_wallet()
returns text language sql stable security definer set search_path = public as $$
  select 'buyer:' || device_id from nfc_accounts where user_id = auth.uid();
$$;
-- รูปต้องเป็น data URL ของรูป หรือลิงก์ https เท่านั้น
create or replace function public.nfc_ok_image(p text, p_max int)
returns boolean language sql immutable set search_path = public as $$
  select p is null or p = '' or (length(p) <= p_max and p !~ '["''<>[:space:]]' and p ~ '^(data:image/[a-z0-9.+-]+;base64,|https://)');
$$;

-- ผูกบัญชี: มีแล้วคืนของเดิม
-- บัญชีที่มีก่อนเปิดสมัคร: รับร้านกับ Wallet ของเครื่องที่ใช้อยู่ · บัญชีใหม่: ได้รหัสสุ่มจากฐานข้อมูลเสมอ จึงสวมร้านของคนอื่นไม่ได้
create or replace function public.nfc_claim_account(p_device text, p_name text default null, p_avatar text default null)
returns public.nfc_accounts language plpgsql security definer set search_path = public as $$
declare a public.nfc_accounts; v_id text := nullif(trim(p_device), ''); v_old boolean;
begin
  if auth.uid() is null then raise exception 'NOT_AUTH'; end if;
  perform pg_advisory_xact_lock(hashtext('nfc_claim_account'));   -- กันสองเครื่องผูกพร้อมกัน
  select * into a from nfc_accounts where user_id = auth.uid();
  if found then return a; end if;
  if not nfc_ok_image(p_avatar, 200000) then p_avatar := null; end if;
  select created_at < timestamptz '2027-01-01 09:30+07' into v_old from auth.users where id = auth.uid();
  if not coalesce(v_old, false) or v_id is null or length(v_id) > 64
     or exists (select 1 from nfc_accounts where nfc_shop_code(device_id) = nfc_shop_code(v_id)) then
    loop
      v_id := gen_random_uuid()::text;
      exit when not exists (select 1 from nfc_accounts where nfc_shop_code(device_id) = nfc_shop_code(v_id))
            and not exists (select 1 from nfc_shops where code = nfc_shop_code(v_id));
    end loop;
  end if;
  insert into nfc_accounts(user_id, device_id, name, avatar) values (auth.uid(), v_id, left(p_name, 40), p_avatar) returning * into a;
  return a;
end $$;

create or replace function public.nfc_update_account(p_name text, p_avatar text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_AUTH'; end if;
  if not nfc_ok_image(p_avatar, 200000) then raise exception 'BAD_IMAGE'; end if;
  update nfc_accounts set name = coalesce(nullif(left(trim(p_name), 40), ''), name), avatar = p_avatar where user_id = auth.uid();
end $$;

/* ---------- 2) กฎของตาราง ---------- */
-- ลบกฎเดิมทุกข้อของตารางเหล่านี้ รวมถึงกฎเก่าที่อาจค้างอยู่ในชื่ออื่น แล้วสร้างใหม่ (ไม่แตะข้อมูล)
do $$
declare p record;
begin
  for p in select tablename, policyname from pg_policies where schemaname = 'public'
    and tablename in ('nfc_shops','nfc_products','nfc_jobs','nfc_wallets','nfc_orders','nfc_txns','nfc_topup_requests') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;
alter table public.nfc_shops          enable row level security;
alter table public.nfc_products       enable row level security;
alter table public.nfc_jobs           enable row level security;
alter table public.nfc_wallets        enable row level security;
alter table public.nfc_orders         enable row level security;
alter table public.nfc_txns           enable row level security;
alter table public.nfc_topup_requests enable row level security;

-- ร้าน เมนู งาน: คนที่ล็อกอินดูได้ทุกร้าน แก้ได้เฉพาะของตัวเอง (ลบร้านผ่านแอปไม่ได้)
create policy nfc_shops_read on public.nfc_shops for select to authenticated using (true);
create policy nfc_shops_add  on public.nfc_shops for insert to authenticated
  with check (code = (select nfc_my_shop()) and 'buyer:' || owner_device = (select nfc_my_wallet()));
create policy nfc_shops_edit on public.nfc_shops for update to authenticated using (code = (select nfc_my_shop()))
  with check (code = (select nfc_my_shop()) and 'buyer:' || owner_device = (select nfc_my_wallet()));

create policy nfc_products_read on public.nfc_products for select to authenticated using (true);
create policy nfc_products_add  on public.nfc_products for insert to authenticated with check (shop = (select nfc_my_shop()));
create policy nfc_products_edit on public.nfc_products for update to authenticated using (shop = (select nfc_my_shop())) with check (shop = (select nfc_my_shop()));
create policy nfc_products_del  on public.nfc_products for delete to authenticated using (shop = (select nfc_my_shop()));

create policy nfc_jobs_read on public.nfc_jobs for select to authenticated using (true);
create policy nfc_jobs_add  on public.nfc_jobs for insert to authenticated with check (shop = (select nfc_my_shop()));
create policy nfc_jobs_edit on public.nfc_jobs for update to authenticated using (shop = (select nfc_my_shop())) with check (shop = (select nfc_my_shop()));
create policy nfc_jobs_del  on public.nfc_jobs for delete to authenticated using (shop = (select nfc_my_shop()));

-- Wallet: ของตัวเอง ลิ้นชักร้านตัวเอง และลูกค้าที่เข้าร้านเราล่าสุด (หน้า "ลูกค้า" ของคนขาย)
create policy nfc_wallets_read on public.nfc_wallets for select to authenticated
  using (id = (select nfc_my_wallet()) or id = (select nfc_my_shop()) || ':shop' or (role = 'buyer' and last_shop = (select nfc_my_shop())));
create policy nfc_wallets_till on public.nfc_wallets for insert to authenticated
  with check (role = 'shop' and balance = 0 and shop = (select nfc_my_shop()) and id = (select nfc_my_shop()) || ':shop');

-- ออเดอร์: เห็นเฉพาะคนซื้อกับร้านที่ขาย · ร้านกดเสิร์ฟ คนซื้อเรียกเก็บเงิน เปลี่ยนอย่างอื่นไม่ได้
create policy nfc_orders_read  on public.nfc_orders for select to authenticated
  using (shop = (select nfc_my_shop()) or buyer_id = (select nfc_my_wallet()));
create policy nfc_orders_serve on public.nfc_orders for update to authenticated
  using (shop = (select nfc_my_shop()) and status = 'ordered') with check (shop = (select nfc_my_shop()) and status = 'served');
create policy nfc_orders_bill  on public.nfc_orders for update to authenticated
  using (buyer_id = (select nfc_my_wallet()) and status = 'served') with check (buyer_id = (select nfc_my_wallet()) and status = 'billing');
revoke update on public.nfc_orders from anon, authenticated;
grant  update (status) on public.nfc_orders to authenticated;

create policy nfc_txns_read on public.nfc_txns for select to authenticated
  using (wallet_id = (select nfc_my_wallet()) or wallet_id = (select nfc_my_shop()) || ':shop');
create policy nfc_topreq_read on public.nfc_topup_requests for select to authenticated
  using (shop = (select nfc_my_shop()) or wallet_id = (select nfc_my_wallet()));

-- รูปที่บันทึกใหม่ต้องเป็นรูปจริง (ไม่ตรวจรูปเก่า)
alter table public.nfc_shops    drop constraint if exists nfc_shops_img_ok;
alter table public.nfc_shops    add  constraint nfc_shops_img_ok    check (nfc_ok_image(logo, 1000000) and nfc_ok_image(owner_avatar, 1000000)) not valid;
alter table public.nfc_products drop constraint if exists nfc_products_img_ok;
alter table public.nfc_products add  constraint nfc_products_img_ok check (nfc_ok_image(image, 1000000) and nfc_ok_image(image_hd, 5000000)) not valid;

/* ---------- 3) ฟังก์ชันเงินและออเดอร์: เช็กว่าคนกดเป็นเจ้าของจริง ---------- */
create or replace function public.nfc_ensure_wallet(p_id text, p_shop text, p_name text, p_role text)
returns public.nfc_wallets language plpgsql security definer set search_path = public as $$
declare w public.nfc_wallets; v_start int := case when p_role = 'buyer' then 500 else 0 end;
begin
  if not coalesce((p_role = 'buyer' and p_id = nfc_my_wallet())
               or (p_role = 'shop' and p_shop = nfc_my_shop() and p_id = p_shop || ':shop'), false) then raise exception 'NOT_YOURS'; end if;
  insert into nfc_wallets(id, shop, name, role, balance, last_shop)
    values (p_id, case when p_role = 'buyer' then null else p_shop end, left(p_name, 40), p_role, v_start,
            case when p_role = 'buyer' then p_shop end)
    on conflict (id) do nothing returning * into w;
  if not found then
    update nfc_wallets set name = left(p_name, 40),
      last_shop = case when p_role = 'buyer' and p_shop is not null then p_shop else last_shop end
      where id = p_id returning * into w;
    return w;
  end if;
  if v_start > 0 then
    insert into nfc_txns(shop, wallet_id, amount, kind, note) values (coalesce(p_shop, 'global'), p_id, v_start, 'topup', 'เงินตั้งต้นลูกค้าใหม่');
  end if;
  return w;
end $$;

create or replace function public.nfc_set_avatar(p_id text, p_avatar text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_id is distinct from nfc_my_wallet() then raise exception 'NOT_YOURS'; end if;
  if not nfc_ok_image(p_avatar, 200000) then raise exception 'BAD_IMAGE'; end if;
  update nfc_wallets set avatar = p_avatar, updated_at = now() where id = p_id;
end $$;

create or replace function public.nfc_place_order(p_shop text, p_buyer text, p_buyer_name text, p_items jsonb, p_total int, p_status text default 'ordered')
returns bigint language plpgsql security definer set search_path = public as $$
declare v_bal int; v_unpaid int; v_id bigint; v_items jsonb; v_sum bigint;
begin
  if p_buyer is null or p_buyer is distinct from nfc_my_wallet() then raise exception 'NOT_YOURS'; end if;
  if p_total <= 0 then raise exception 'BAD_TOTAL'; end if;
  if p_shop = nfc_my_shop() then raise exception 'OWN_SHOP'; end if;
  if not nfc_shop_is_open(p_shop) then raise exception 'SHOP_CLOSED'; end if;
  -- ชื่อและราคาเอาจากเมนูจริงของร้าน ไม่เชื่อตัวเลขที่แอปส่งมา
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100
     or exists (select 1 from jsonb_array_elements(p_items) i where coalesce(i->>'qty', '') !~ '^[1-9][0-9]{0,3}$' or coalesce(i->>'id', '') !~ '^[0-9]{1,18}$') then
    raise exception 'BAD_ITEMS';
  end if;
  select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price', p.price, 'qty', (i.v->>'qty')::int, 'emoji', p.emoji) order by i.n), sum(p.price::bigint * (i.v->>'qty')::int)
    into v_items, v_sum from jsonb_array_elements(p_items) with ordinality i(v, n) join nfc_products p on p.id = (i.v->>'id')::bigint and p.shop = p_shop;
  if coalesce(jsonb_array_length(v_items), 0) <> jsonb_array_length(p_items) or v_sum <> p_total then raise exception 'PRICE_CHANGED'; end if;
  select balance into v_bal from nfc_wallets where id = p_buyer for update;
  if v_bal is null then raise exception 'NO_WALLET'; end if;
  select coalesce(sum(total), 0) into v_unpaid from nfc_orders where buyer_id = p_buyer and status in ('ordered','served','billing');
  if v_bal < v_unpaid + p_total then raise exception 'NOT_ENOUGH'; end if;
  insert into nfc_orders(shop, buyer_id, buyer_name, items, total, status)
    values (p_shop, p_buyer, left(p_buyer_name, 40), v_items, p_total, 'ordered') returning id into v_id;
  return v_id;
end $$;

-- ตัดเงินจริง: เรียกจากแอปตรงๆ ไม่ได้ ต้องผ่าน nfc_confirm_payment หรือ nfc_auto_pay
create or replace function public.nfc_pay_order(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare o public.nfc_orders; v_bal int; v_till text; v_name text;
begin
  select * into o from nfc_orders where id = p_id for update;
  if not found then raise exception 'NO_ORDER'; end if;
  if o.status = 'paid' then return; end if;
  if o.status <> 'billing' then raise exception 'NOT_BILLING'; end if;
  v_till := o.shop || ':shop';
  select name into v_name from nfc_shops where code = o.shop;
  select balance into v_bal from nfc_wallets where id = o.buyer_id for update;
  if v_bal is null then raise exception 'NO_WALLET'; end if;
  if v_bal < o.total then raise exception 'NOT_ENOUGH'; end if;
  update nfc_wallets set balance = balance - o.total, updated_at = now() where id = o.buyer_id;
  insert into nfc_wallets(id, shop, name, role, balance) values (v_till, o.shop, 'ลิ้นชักร้าน', 'shop', 0) on conflict (id) do nothing;
  update nfc_wallets set balance = balance + o.total, updated_at = now() where id = v_till;
  update nfc_orders set status = 'paid', paid_at = now() where id = p_id;
  insert into nfc_txns(shop, wallet_id, amount, kind, note, order_id) values
    (o.shop, o.buyer_id, -o.total, 'pay', coalesce(v_name, 'ร้าน') || ' #' || p_id, p_id),
    (o.shop, v_till, o.total, 'sale', 'รับเงิน #' || p_id || ' · ' || o.buyer_name, p_id);
end $$;

-- คนขายยืนยันรับเงิน: เฉพาะออเดอร์ของร้านตัวเอง
create or replace function public.nfc_confirm_payment(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from nfc_orders where id = p_id and shop = nfc_my_shop()) then raise exception 'NOT_YOURS'; end if;
  perform nfc_pay_order(p_id);
end $$;

-- เสิร์ฟครบ 2 นาทีเก็บเงินเอง: เรียกได้ทั้งคนซื้อและร้านของออเดอร์นั้น (ผลลัพธ์เหมือนอัปเดต 19)
create or replace function public.nfc_auto_pay(p_id bigint)
returns int language plpgsql security definer set search_path = public as $$
declare o public.nfc_orders; v_bal int;
begin
  if not exists (select 1 from nfc_orders where id = p_id and (shop = nfc_my_shop() or buyer_id = nfc_my_wallet())) then return 0; end if;
  select * into o from nfc_orders where id = p_id for update;
  if o.served_at is null or o.status not in ('served','billing') then return 0; end if;
  if now() < o.served_at + interval '2 minutes' then
    return greatest(1, ceil(extract(epoch from o.served_at + interval '2 minutes' - now())))::int;
  end if;
  if o.status = 'served' then update nfc_orders set status = 'billing' where id = p_id; end if;
  select balance into v_bal from nfc_wallets where id = o.buyer_id for update;
  if coalesce(v_bal, 0) < o.total then return -1; end if;
  perform nfc_pay_order(p_id);
  return 0;
end $$;

-- ร้านยกเลิก: เฉพาะออเดอร์ของร้านตัวเอง · ก่อนจ่ายไม่ต้องคืนเงิน ออเดอร์แบบเก่าที่ตัดเงินไปแล้วคืนเงินให้
create or replace function public.nfc_cancel_order(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare o public.nfc_orders; v_till text;
begin
  select * into o from nfc_orders where id = p_id for update;
  if not found then return; end if;
  if o.shop is distinct from nfc_my_shop() then raise exception 'NOT_YOURS'; end if;
  if o.status in ('ordered','served','billing') then
    update nfc_orders set status = 'cancelled' where id = p_id;
  elsif o.status = 'ready' or (o.status = 'paid' and o.paid_at is null) then
    v_till := o.shop || ':shop';
    update nfc_orders set status = 'cancelled' where id = p_id;
    update nfc_wallets set balance = greatest(0, balance - o.total), updated_at = now() where id = v_till;
    insert into nfc_txns(shop, wallet_id, amount, kind, note, order_id) values (o.shop, v_till, -o.total, 'refund', 'ยกเลิก #' || p_id, p_id);
    if o.buyer_id is not null then
      update nfc_wallets set balance = balance + o.total, updated_at = now() where id = o.buyer_id;
      insert into nfc_txns(shop, wallet_id, amount, kind, note, order_id) values (o.shop, o.buyer_id, o.total, 'refund', 'คืนเงิน #' || p_id, p_id);
    end if;
  end if;
end $$;

create or replace function public.nfc_buyer_cancel_order(p_id bigint)
returns text language plpgsql security definer set search_path = public as $$
declare o public.nfc_orders;
begin
  select * into o from nfc_orders where id = p_id for update;
  if not found then return null; end if;
  if nfc_my_wallet() is null or o.buyer_id is distinct from nfc_my_wallet() then raise exception 'NOT_YOURS'; end if;
  if o.status <> 'ordered' then return o.status; end if;
  update nfc_orders set status = 'cancelled' where id = p_id;
  return 'cancelled';
end $$;

create or replace function public.nfc_claim_daily(p_wallet text)
returns int language plpgsql security definer set search_path = public as $$
declare v_today date := ((now() at time zone 'Asia/Bangkok') - interval '8 hours')::date; w public.nfc_wallets;  -- วันใหม่เริ่ม 08:00 น.
begin
  if p_wallet is distinct from nfc_my_wallet() then raise exception 'NOT_YOURS'; end if;
  select * into w from nfc_wallets where id = p_wallet and role = 'buyer' for update;
  if not found then return 0; end if;
  if w.last_daily is not null and w.last_daily >= v_today then return 0; end if;
  update nfc_wallets set balance = balance + 100, last_daily = v_today, updated_at = now() where id = p_wallet;
  insert into nfc_txns(shop, wallet_id, amount, kind, note)
    values (coalesce(w.last_shop, 'global'), p_wallet, 100, 'daily', 'ค่าขนมประจำวัน');
  return 100;
end $$;

create or replace function public.nfc_withdraw(p_shop text, p_to text, p_name text, p_amount int)
returns void language plpgsql security definer set search_path = public as $$
declare v_till text := p_shop || ':shop'; v_bal int;
begin
  if p_shop is distinct from nfc_my_shop() or p_to is distinct from nfc_my_wallet() then raise exception 'NOT_YOURS'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'BAD_AMOUNT'; end if;
  select balance into v_bal from nfc_wallets where id = v_till for update;
  if v_bal is null or v_bal < p_amount then raise exception 'NOT_ENOUGH'; end if;
  insert into nfc_wallets(id, shop, name, role, balance, last_shop) values (p_to, null, left(p_name, 40), 'buyer', 0, p_shop)
    on conflict (id) do nothing;
  update nfc_wallets set balance = balance - p_amount, updated_at = now() where id = v_till;
  update nfc_wallets set balance = balance + p_amount, updated_at = now() where id = p_to;
  insert into nfc_txns(shop, wallet_id, amount, kind, note) values
    (p_shop, v_till, -p_amount, 'withdraw', 'ถอนเข้า Wallet ส่วนตัว'),
    (p_shop, p_to,    p_amount, 'withdraw', 'ถอนเงินจากร้าน');
end $$;

-- ส่งงาน: ด้วย Wallet ตัวเอง และไม่ใช่งานของร้านตัวเอง (กันจ่ายค่าจ้างให้ตัวเอง)
create or replace function public.nfc_submit_job(p_job bigint, p_wallet text, p_name text)
returns bigint language plpgsql security definer set search_path = public as $$
declare j public.nfc_jobs; v_id bigint;
begin
  if p_wallet is null or p_wallet is distinct from nfc_my_wallet() then raise exception 'NOT_YOURS'; end if;
  select * into j from nfc_jobs where id = p_job and active;
  if not found then raise exception 'NO_JOB'; end if;
  if j.shop = nfc_my_shop() then raise exception 'OWN_SHOP'; end if;
  if exists (select 1 from nfc_topup_requests where job_id = p_job and wallet_id = p_wallet and status = 'pending') then
    raise exception 'ALREADY_SENT';
  end if;
  insert into nfc_topup_requests(shop, wallet_id, buyer_name, amount, note, job_id)
    values (j.shop, p_wallet, left(p_name, 40), j.reward, coalesce(j.emoji, '💪') || ' ' || j.title, j.id) returning id into v_id;
  return v_id;
end $$;

create or replace function public.nfc_decide_topup(p_id bigint, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r public.nfc_topup_requests;
begin
  select * into r from nfc_topup_requests where id = p_id for update;
  if not found or r.status <> 'pending' then return; end if;
  if r.shop is distinct from nfc_my_shop() or r.wallet_id = nfc_my_wallet() then raise exception 'NOT_YOURS'; end if;
  update nfc_topup_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now() where id = p_id;
  if p_approve then
    update nfc_wallets set balance = balance + r.amount, updated_at = now() where id = r.wallet_id;
    insert into nfc_txns(shop, wallet_id, amount, kind, note)
      values (r.shop, r.wallet_id, r.amount, 'job', 'ค่าจ้าง: ' || coalesce(r.note, 'ทำงาน'));
  end if;
end $$;

-- หน้าเข้าสู่ระบบถามว่ารันไฟล์นี้แล้วหรือยัง ถึงจะแสดงปุ่มสมัครสมาชิก
create or replace function public.nfc_signup_ready()
returns boolean language sql immutable set search_path = public as $$ select true $$;

/* ---------- 4) ใครเรียกฟังก์ชันไหนได้ ---------- */
do $$
declare f record;
begin
  for f in select oid::regprocedure as sig, proname from pg_proc where pronamespace = 'public'::regnamespace and proname in
    ('nfc_shop_code','nfc_my_shop','nfc_my_wallet','nfc_ok_image','nfc_claim_account','nfc_update_account','nfc_ensure_wallet','nfc_set_avatar',
     'nfc_place_order','nfc_pay_order','nfc_confirm_payment','nfc_auto_pay','nfc_cancel_order','nfc_buyer_cancel_order','nfc_claim_daily',
     'nfc_withdraw','nfc_submit_job','nfc_decide_topup','nfc_shop_is_open','nfc_signup_ready') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname <> 'nfc_pay_order' then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname = 'nfc_signup_ready' then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;

/* ---------- 5) ไฟล์รูป: อัปโหลด ดูรายชื่อ และลบได้เฉพาะโฟลเดอร์ร้านตัวเอง (รูปยังเปิดดูได้ทุกคนตามเดิม) ---------- */
drop policy if exists nfc_images_upload on storage.objects;
drop policy if exists nfc_images_delete on storage.objects;
drop policy if exists nfc_images_list   on storage.objects;
create policy nfc_images_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'nfc-images' and split_part(name, '/', 1) = (select public.nfc_my_shop()));
create policy nfc_images_delete on storage.objects for delete to authenticated
  using (bucket_id = 'nfc-images' and split_part(name, '/', 1) = (select public.nfc_my_shop()));
create policy nfc_images_list on storage.objects for select to authenticated
  using (bucket_id = 'nfc-images' and split_part(name, '/', 1) = (select public.nfc_my_shop()));

notify pgrst, 'reload schema';
commit;

/* ---------- ผลตรวจ (เหมือนไฟล์ check-25-nfc-access.sql) ---------- */
with pol as (
  select schemaname, tablename, policyname, cmd, coalesce(qual, '') || ' ' || coalesce(with_check, '') as rule,
         coalesce(roles::text, '') ~ '(anon|public)' as anyone
  from pg_policies
  where (schemaname = 'public' and tablename like 'nfc\_%')
     or (schemaname = 'storage' and tablename = 'objects' and coalesce(qual, '') || coalesce(with_check, '') like '%nfc-images%')
), fn as (
  select p.oid, p.proname, p.prosrc from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'nfc\_%'
), want(t, readable) as (values ('nfc_shops', true), ('nfc_products', true), ('nfc_jobs', true),
  ('nfc_wallets', false), ('nfc_orders', false), ('nfc_txns', false), ('nfc_topup_requests', false), ('nfc_accounts', false)
), owned as (
  select s.code, s.name, a.user_id,
    (select u.email from auth.users u where u.id = a.user_id) as email,
    (select string_agg(distinct u.email, ', ') from storage.objects o join auth.users u on u.id = o.owner
      where o.bucket_id = 'nfc-images' and split_part(o.name, '/', 1) = s.code) as guess
  from public.nfc_shops s
  left join public.nfc_accounts a on 'S' || upper(left(replace(a.device_id, '-', ''), 7)) = s.code
)
select '1 กฎ' as หมวด, case when to_regclass('public.' || t) is null then '❌' 
         when not (select relrowsecurity from pg_class where oid = to_regclass('public.' || t)) then '❌'
         when exists (select 1 from pol where tablename = t and (anyone or (rule !~ 'nfc_my_|auth\.uid' and not (readable and cmd = 'SELECT')))) then '❌'
         else '✅' end as ผล,
       t as รายการ,
       case when to_regclass('public.' || t) is null then 'ยังไม่มีตารางนี้ ต้องรันอัปเดต 25'
            when readable then 'ทุกบัญชีดูได้ แก้ได้เฉพาะเจ้าของร้าน' else 'เห็นเฉพาะคนที่เกี่ยวข้อง' end as ควรเป็น
from want
union all
select '1 กฎ', case when count(*) = 3 and bool_and(rule like '%nfc_my_shop%') then '✅' else '❌' end, 'ไฟล์รูป nfc-images', 'อัปโหลดและลบได้เฉพาะโฟลเดอร์ร้านตัวเอง'
from pol where schemaname = 'storage'
union all
select '1 กฎ', case when count(fn.oid) > 0 and bool_and(fn.prosrc ~ 'nfc_my_') and not bool_or(has_function_privilege('anon', fn.oid, 'execute')) then '✅' else '❌' end, w.n, 'เช็กว่าคนกดเป็นเจ้าของ'
from unnest(array['nfc_ensure_wallet','nfc_set_avatar','nfc_place_order','nfc_confirm_payment','nfc_auto_pay','nfc_cancel_order',
  'nfc_buyer_cancel_order','nfc_claim_daily','nfc_withdraw','nfc_submit_job','nfc_decide_topup']) w(n) left join fn on fn.proname = w.n group by w.n
union all
select '1 กฎ', case when count(fn.oid) > 0 and bool_and(prosrc ~ 'v_old') then '✅' else '❌' end, 'nfc_claim_account', 'บัญชีใหม่สวมร้านคนอื่นไม่ได้' from (select 1) x left join fn on proname = 'nfc_claim_account'
union all
select '1 กฎ', case when has_column_privilege('authenticated', 'public.nfc_orders', 'total', 'update') then '❌' else '✅' end, 'ยอดเงินในออเดอร์', 'แก้จากแอปไม่ได้'
union all
select '2 ร้าน', case when user_id is null then '⏳' else '✅' end, code || ' · ' || name,
       case when user_id is not null then 'เจ้าของ: ' || coalesce(email, '?')
            else 'ยังไม่ผูกกับอีเมล ให้เปิดแอปจากเครื่องที่ใช้ร้านนี้' || coalesce(' · น่าจะเป็นของ ' || guess, '') end
from owned
order by 1, 2 desc, 3;
