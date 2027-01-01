-- NFC Shop · รันทั้งไฟล์ใน Supabase → SQL Editor (รันซ้ำได้)
-- ใช้ project เดียวกับ PuiJod ได้ ทุกตารางขึ้นต้นด้วย nfc_
-- เงินทั้งหมดเป็น "เงินจำลอง" ใน NFC Wallet ไม่มีการจ่ายเงินจริง

/* ---------------- POS ร้านจำลอง ---------------- */
create table if not exists public.nfc_shops (
  code             text primary key,
  name             text not null,
  allow_self_topup boolean not null default true,
  start_balance    int not null default 500,
  created_at       timestamptz not null default now()
);

create table if not exists public.nfc_products (
  id         bigint generated always as identity primary key,
  shop       text not null references public.nfc_shops(code) on delete cascade,
  name       text not null,
  price      int  not null check (price >= 0),
  category   text not null default 'ทั่วไป',
  emoji      text,
  image      text,               -- รูปย่อ (data URL ~20-40KB)
  available  boolean not null default true,
  sort       int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists nfc_products_shop_idx on public.nfc_products (shop);

create table if not exists public.nfc_wallets (
  id         text primary key,    -- "<shop>:<device>" หรือ "<shop>:shop" (ลิ้นชักร้าน)
  shop       text not null,
  name       text not null,
  role       text not null check (role in ('buyer','seller','shop')),
  balance    int  not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);
create index if not exists nfc_wallets_shop_idx on public.nfc_wallets (shop);

create table if not exists public.nfc_orders (
  id         bigint generated always as identity primary key,
  shop       text not null,
  buyer_id   text,
  buyer_name text not null,
  items      jsonb not null,
  total      int  not null check (total >= 0),
  status     text not null default 'paid' check (status in ('paid','ready','done','cancelled')),
  created_at timestamptz not null default now()
);
create index if not exists nfc_orders_shop_idx on public.nfc_orders (shop, id desc);

create table if not exists public.nfc_txns (
  id         bigint generated always as identity primary key,
  shop       text not null,
  wallet_id  text not null,
  amount     int  not null,
  kind       text not null,       -- topup | pay | sale | refund | adjust
  note       text,
  order_id   bigint,
  created_at timestamptz not null default now()
);
create index if not exists nfc_txns_wallet_idx on public.nfc_txns (wallet_id, id desc);

/* ---------- functions (ตัด/เติมเงินแบบ transaction เดียว) ---------- */
create or replace function public.nfc_ensure_wallet(p_id text, p_shop text, p_name text, p_role text)
returns public.nfc_wallets language plpgsql security definer set search_path = public as $$
declare w public.nfc_wallets; v_start int;
begin
  select * into w from nfc_wallets where id = p_id;
  if found then
    if w.name <> p_name then update nfc_wallets set name = p_name where id = p_id returning * into w; end if;
    return w;
  end if;
  select case when p_role = 'buyer' then start_balance else 0 end into v_start from nfc_shops where code = p_shop;
  insert into nfc_wallets(id, shop, name, role, balance) values (p_id, p_shop, p_name, p_role, coalesce(v_start, 0)) returning * into w;
  if coalesce(v_start, 0) > 0 then
    insert into nfc_txns(shop, wallet_id, amount, kind, note) values (p_shop, p_id, v_start, 'topup', 'เงินตั้งต้น');
  end if;
  return w;
end $$;

create or replace function public.nfc_topup(p_wallet text, p_amount int, p_note text default 'เติมเงิน')
returns int language plpgsql security definer set search_path = public as $$
declare v_bal int; v_shop text;
begin
  if abs(p_amount) > 100000 then raise exception 'AMOUNT_TOO_LARGE'; end if;
  select balance, shop into v_bal, v_shop from nfc_wallets where id = p_wallet for update;
  if v_bal is null then raise exception 'NO_WALLET'; end if;
  if v_bal + p_amount < 0 then raise exception 'NOT_ENOUGH'; end if;
  update nfc_wallets set balance = balance + p_amount, updated_at = now() where id = p_wallet;
  insert into nfc_txns(shop, wallet_id, amount, kind, note)
    values (v_shop, p_wallet, p_amount, case when p_amount >= 0 then 'topup' else 'adjust' end, p_note);
  return v_bal + p_amount;
end $$;

create or replace function public.nfc_place_order(p_shop text, p_buyer text, p_buyer_name text, p_items jsonb, p_total int, p_status text default 'paid')
returns bigint language plpgsql security definer set search_path = public as $$
declare v_bal int; v_id bigint; v_till text := p_shop || ':shop';
begin
  if p_total < 0 then raise exception 'BAD_TOTAL'; end if;
  if p_buyer is not null then
    select balance into v_bal from nfc_wallets where id = p_buyer and shop = p_shop for update;
    if v_bal is null then raise exception 'NO_WALLET'; end if;
    if v_bal < p_total then raise exception 'NOT_ENOUGH'; end if;
    update nfc_wallets set balance = balance - p_total, updated_at = now() where id = p_buyer;
  end if;
  insert into nfc_wallets(id, shop, name, role, balance) values (v_till, p_shop, 'ลิ้นชักร้าน', 'shop', 0) on conflict (id) do nothing;
  update nfc_wallets set balance = balance + p_total, updated_at = now() where id = v_till;
  insert into nfc_orders(shop, buyer_id, buyer_name, items, total, status)
    values (p_shop, p_buyer, p_buyer_name, p_items, p_total, p_status) returning id into v_id;
  if p_buyer is not null then
    insert into nfc_txns(shop, wallet_id, amount, kind, note, order_id) values (p_shop, p_buyer, -p_total, 'pay', 'ออเดอร์ #' || v_id, v_id);
  end if;
  insert into nfc_txns(shop, wallet_id, amount, kind, note, order_id) values (p_shop, v_till, p_total, 'sale', 'ขาย #' || v_id || ' · ' || p_buyer_name, v_id);
  return v_id;
end $$;

create or replace function public.nfc_cancel_order(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare o public.nfc_orders; v_till text;
begin
  select * into o from nfc_orders where id = p_id for update;
  if not found or o.status in ('cancelled','done') then return; end if;
  v_till := o.shop || ':shop';
  update nfc_orders set status = 'cancelled' where id = p_id;
  update nfc_wallets set balance = greatest(0, balance - o.total), updated_at = now() where id = v_till;
  insert into nfc_txns(shop, wallet_id, amount, kind, note, order_id) values (o.shop, v_till, -o.total, 'refund', 'ยกเลิก #' || p_id, p_id);
  if o.buyer_id is not null then
    update nfc_wallets set balance = balance + o.total, updated_at = now() where id = o.buyer_id;
    insert into nfc_txns(shop, wallet_id, amount, kind, note, order_id) values (o.shop, o.buyer_id, o.total, 'refund', 'คืนเงิน #' || p_id, p_id);
  end if;
end $$;

grant execute on function public.nfc_ensure_wallet, public.nfc_topup, public.nfc_place_order, public.nfc_cancel_order to anon, authenticated;

/* ---------------- RLS ----------------
   แอปเล่นได้โดยไม่ต้องล็อกอิน: อ่านได้ทุกตาราง, แก้ร้าน/เมนู/สถานะออเดอร์ได้
   ยอดเงินใน wallet เปลี่ยนได้ผ่าน function ด้านบนเท่านั้น */
alter table public.nfc_shops    enable row level security;
alter table public.nfc_products enable row level security;
alter table public.nfc_wallets  enable row level security;
alter table public.nfc_orders   enable row level security;
alter table public.nfc_txns     enable row level security;

drop policy if exists nfc_shops_all    on public.nfc_shops;
drop policy if exists nfc_products_all on public.nfc_products;
drop policy if exists nfc_wallets_read on public.nfc_wallets;
drop policy if exists nfc_wallets_till on public.nfc_wallets;
drop policy if exists nfc_orders_read  on public.nfc_orders;
drop policy if exists nfc_orders_upd   on public.nfc_orders;
drop policy if exists nfc_txns_read    on public.nfc_txns;

create policy nfc_shops_all    on public.nfc_shops    for all    to anon, authenticated using (true) with check (true);
create policy nfc_products_all on public.nfc_products for all    to anon, authenticated using (true) with check (true);
create policy nfc_wallets_read on public.nfc_wallets  for select to anon, authenticated using (true);
create policy nfc_wallets_till on public.nfc_wallets  for insert to anon, authenticated with check (role = 'shop' and balance = 0);
create policy nfc_orders_read  on public.nfc_orders   for select to anon, authenticated using (true);
create policy nfc_orders_upd   on public.nfc_orders   for update to anon, authenticated using (true) with check (status in ('paid','ready','done'));
create policy nfc_txns_read    on public.nfc_txns     for select to anon, authenticated using (true);

/* ---------------- Realtime (ให้คนขาย/คนซื้อต่างเครื่องเห็นกันทันที) ---------------- */
do $$
declare t text;
begin
  foreach t in array array['nfc_shops','nfc_products','nfc_wallets','nfc_orders'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ===== อัปเดต 2 (ดู update-2-open-shop.sql) =====
-- NFC Shop · อัปเดต 2: เปิด/ปิดร้าน + เลือกร้าน + Wallet คนซื้อใบเดียวใช้ได้ทุกร้าน
-- รันหลัง schema.sql (รันซ้ำได้)

alter table public.nfc_shops   add column if not exists is_open      boolean not null default false;
alter table public.nfc_shops   add column if not exists last_seen    timestamptz;
alter table public.nfc_shops   add column if not exists owner_name   text;
alter table public.nfc_shops   add column if not exists owner_device text;
alter table public.nfc_wallets add column if not exists last_shop    text;
alter table public.nfc_wallets alter column shop drop not null;
create index if not exists nfc_shops_open_idx on public.nfc_shops (is_open, last_seen desc);
create index if not exists nfc_wallets_last_shop_idx on public.nfc_wallets (last_shop);

create or replace function public.nfc_ensure_wallet(p_id text, p_shop text, p_name text, p_role text)
returns public.nfc_wallets language plpgsql security definer set search_path = public as $$
declare w public.nfc_wallets; v_start int;
begin
  select * into w from nfc_wallets where id = p_id;
  if found then
    update nfc_wallets set name = p_name,
      last_shop = case when p_role = 'buyer' and p_shop is not null then p_shop else last_shop end
      where id = p_id returning * into w;
    return w;
  end if;
  if p_role = 'buyer' then
    select coalesce((select start_balance from nfc_shops where code = p_shop), 500) into v_start;
  else v_start := 0; end if;
  insert into nfc_wallets(id, shop, name, role, balance, last_shop)
    values (p_id, case when p_role = 'buyer' then null else p_shop end, p_name, p_role, v_start,
            case when p_role = 'buyer' then p_shop end)
    returning * into w;
  if v_start > 0 then
    insert into nfc_txns(shop, wallet_id, amount, kind, note) values (coalesce(p_shop, 'global'), p_id, v_start, 'topup', 'เงินตั้งต้น');
  end if;
  return w;
end $$;

create or replace function public.nfc_topup(p_wallet text, p_amount int, p_note text default 'เติมเงิน')
returns int language plpgsql security definer set search_path = public as $$
declare v_bal int; v_shop text;
begin
  if abs(p_amount) > 100000 then raise exception 'AMOUNT_TOO_LARGE'; end if;
  select balance, coalesce(shop, last_shop, 'global') into v_bal, v_shop from nfc_wallets where id = p_wallet for update;
  if v_bal is null then raise exception 'NO_WALLET'; end if;
  if v_bal + p_amount < 0 then raise exception 'NOT_ENOUGH'; end if;
  update nfc_wallets set balance = balance + p_amount, updated_at = now() where id = p_wallet;
  insert into nfc_txns(shop, wallet_id, amount, kind, note)
    values (v_shop, p_wallet, p_amount, case when p_amount >= 0 then 'topup' else 'adjust' end, p_note);
  return v_bal + p_amount;
end $$;

create or replace function public.nfc_place_order(p_shop text, p_buyer text, p_buyer_name text, p_items jsonb, p_total int, p_status text default 'paid')
returns bigint language plpgsql security definer set search_path = public as $$
declare v_bal int; v_id bigint; v_till text := p_shop || ':shop'; v_name text;
begin
  if p_total < 0 then raise exception 'BAD_TOTAL'; end if;
  select name into v_name from nfc_shops where code = p_shop;
  if v_name is null then raise exception 'NO_SHOP'; end if;
  if p_status = 'paid' and not exists (select 1 from nfc_shops where code = p_shop and is_open
       and last_seen > now() - interval '3 minutes') then
    raise exception 'SHOP_CLOSED';
  end if;
  if p_buyer is not null then
    select balance into v_bal from nfc_wallets where id = p_buyer for update;
    if v_bal is null then raise exception 'NO_WALLET'; end if;
    if v_bal < p_total then raise exception 'NOT_ENOUGH'; end if;
    update nfc_wallets set balance = balance - p_total, updated_at = now() where id = p_buyer;
  end if;
  insert into nfc_wallets(id, shop, name, role, balance) values (v_till, p_shop, 'ลิ้นชักร้าน', 'shop', 0) on conflict (id) do nothing;
  update nfc_wallets set balance = balance + p_total, updated_at = now() where id = v_till;
  insert into nfc_orders(shop, buyer_id, buyer_name, items, total, status)
    values (p_shop, p_buyer, p_buyer_name, p_items, p_total, p_status) returning id into v_id;
  if p_buyer is not null then
    insert into nfc_txns(shop, wallet_id, amount, kind, note, order_id) values (p_shop, p_buyer, -p_total, 'pay', v_name || ' #' || v_id, v_id);
  end if;
  insert into nfc_txns(shop, wallet_id, amount, kind, note, order_id) values (p_shop, v_till, p_total, 'sale', 'ขาย #' || v_id || ' · ' || p_buyer_name, v_id);
  return v_id;
end $$;

grant execute on function public.nfc_ensure_wallet, public.nfc_topup, public.nfc_place_order to anon, authenticated;

-- ===== อัปเดต 3 =====
-- NFC Shop · อัปเดต 3: โลโก้ร้าน (รันซ้ำได้)
alter table public.nfc_shops add column if not exists logo text;  -- รูปย่อ data URL

-- ===== อัปเดต 4 =====
-- NFC Shop · อัปเดต 4: รูปผู้ใช้ (รันซ้ำได้)
alter table public.nfc_wallets add column if not exists avatar       text;  -- รูปคนซื้อ (data URL)
alter table public.nfc_shops   add column if not exists owner_avatar text;  -- รูปคนขาย

create or replace function public.nfc_set_avatar(p_id text, p_avatar text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_avatar is not null and length(p_avatar) > 200000 then raise exception 'IMAGE_TOO_LARGE'; end if;
  update nfc_wallets set avatar = p_avatar, updated_at = now() where id = p_id;
end $$;
grant execute on function public.nfc_set_avatar to anon, authenticated;

-- ===== อัปเดต 5 =====
-- NFC Shop · อัปเดต 5: ต้องล็อกอินก่อนถึงใช้ได้ (บัญชี Supabase เดียวกับ PuiJod)
-- หลังรัน: ผู้ที่ไม่ได้ล็อกอิน (anon) อ่าน/เขียนข้อมูลร้าน เมนู wallet ออเดอร์ ไม่ได้อีก  (รันซ้ำได้)

drop policy if exists nfc_shops_all    on public.nfc_shops;
drop policy if exists nfc_products_all on public.nfc_products;
drop policy if exists nfc_wallets_read on public.nfc_wallets;
drop policy if exists nfc_wallets_till on public.nfc_wallets;
drop policy if exists nfc_orders_read  on public.nfc_orders;
drop policy if exists nfc_orders_upd   on public.nfc_orders;
drop policy if exists nfc_txns_read    on public.nfc_txns;

create policy nfc_shops_all    on public.nfc_shops    for all    to authenticated using (true) with check (true);
create policy nfc_products_all on public.nfc_products for all    to authenticated using (true) with check (true);
create policy nfc_wallets_read on public.nfc_wallets  for select to authenticated using (true);
create policy nfc_wallets_till on public.nfc_wallets  for insert to authenticated with check (role = 'shop' and balance = 0);
create policy nfc_orders_read  on public.nfc_orders   for select to authenticated using (true);
create policy nfc_orders_upd   on public.nfc_orders   for update to authenticated using (true) with check (status in ('paid','ready','done'));
create policy nfc_txns_read    on public.nfc_txns     for select to authenticated using (true);

revoke execute on function public.nfc_ensure_wallet, public.nfc_topup, public.nfc_place_order,
  public.nfc_cancel_order, public.nfc_set_avatar from public, anon;
grant  execute on function public.nfc_ensure_wallet, public.nfc_topup, public.nfc_place_order,
  public.nfc_cancel_order, public.nfc_set_avatar to authenticated;

-- ===== อัปเดต 6 =====
-- NFC Shop · อัปเดต 6: ลูกค้าสั่ง → คนขายทำ/เสิร์ฟ → ลูกค้าเรียกเก็บเงิน → คนขายยืนยันรับเงิน (ตัด Wallet ตอนยืนยัน)
-- รันซ้ำได้
alter table public.nfc_orders drop constraint if exists nfc_orders_status_check;
alter table public.nfc_orders add constraint nfc_orders_status_check
  check (status in ('ordered','served','billing','paid','ready','done','cancelled'));
alter table public.nfc_orders alter column status set default 'ordered';
alter table public.nfc_orders add column if not exists paid_at timestamptz;

-- ลูกค้า/คนขายเปลี่ยนสถานะเองได้แค่ ordered/served/billing ส่วน paid ต้องผ่าน nfc_confirm_payment
drop policy if exists nfc_orders_upd on public.nfc_orders;
create policy nfc_orders_upd on public.nfc_orders for update to authenticated
  using (status in ('ordered','served','billing')) with check (status in ('ordered','served','billing'));

-- สั่งอาหาร: ยังไม่ตัดเงิน แต่เช็กว่าเงินพอ (รวมยอดที่ยังค้างจ่าย)
create or replace function public.nfc_place_order(p_shop text, p_buyer text, p_buyer_name text, p_items jsonb, p_total int, p_status text default 'ordered')
returns bigint language plpgsql security definer set search_path = public as $$
declare v_bal int; v_unpaid int; v_id bigint;
begin
  if p_total <= 0 then raise exception 'BAD_TOTAL'; end if;
  if p_buyer is null then raise exception 'NO_WALLET'; end if;
  if not exists (select 1 from nfc_shops where code = p_shop and is_open and last_seen > now() - interval '3 minutes') then
    raise exception 'SHOP_CLOSED';
  end if;
  select balance into v_bal from nfc_wallets where id = p_buyer for update;
  if v_bal is null then raise exception 'NO_WALLET'; end if;
  select coalesce(sum(total), 0) into v_unpaid from nfc_orders where buyer_id = p_buyer and status in ('ordered','served','billing');
  if v_bal < v_unpaid + p_total then raise exception 'NOT_ENOUGH'; end if;
  insert into nfc_orders(shop, buyer_id, buyer_name, items, total, status)
    values (p_shop, p_buyer, p_buyer_name, p_items, p_total, 'ordered') returning id into v_id;
  return v_id;
end $$;

-- คนขายยืนยันรับเงิน: ตัด Wallet ลูกค้า → เข้าลิ้นชักร้าน
create or replace function public.nfc_confirm_payment(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare o public.nfc_orders; v_bal int; v_till text; v_name text;
begin
  select * into o from nfc_orders where id = p_id for update;
  if not found then raise exception 'NO_ORDER'; end if;
  if o.status not in ('ordered','served','billing') then return; end if;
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

-- ยกเลิก: ก่อนจ่ายไม่ต้องคืนเงิน, ออเดอร์แบบเก่าที่ตัดเงินไปแล้ว (paid เดิม/ready) คืนเงินให้
create or replace function public.nfc_cancel_order(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare o public.nfc_orders; v_till text;
begin
  select * into o from nfc_orders where id = p_id for update;
  if not found then return; end if;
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

revoke execute on function public.nfc_place_order, public.nfc_confirm_payment, public.nfc_cancel_order from public, anon;
grant  execute on function public.nfc_place_order, public.nfc_confirm_payment, public.nfc_cancel_order to authenticated;

-- ===== อัปเดต 7 =====
-- NFC Shop · อัปเดต 7: ลูกค้าเติมเงินเองไม่ได้ → ส่ง "คำขอเติมเงิน" ให้คนขายอนุมัติ, ลูกค้าใหม่ได้ 500 (รันซ้ำได้)

create table if not exists public.nfc_topup_requests (
  id         bigint generated always as identity primary key,
  shop       text not null,
  wallet_id  text not null,
  buyer_name text not null,
  amount     int  not null check (amount > 0 and amount <= 5000),
  note       text,
  status     text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists nfc_topup_req_shop_idx on public.nfc_topup_requests (shop, id desc);
alter table public.nfc_topup_requests enable row level security;
drop policy if exists nfc_topreq_read   on public.nfc_topup_requests;
drop policy if exists nfc_topreq_insert on public.nfc_topup_requests;
create policy nfc_topreq_read   on public.nfc_topup_requests for select to authenticated using (true);
create policy nfc_topreq_insert on public.nfc_topup_requests for insert to authenticated with check (status = 'pending');

-- คนขายอนุมัติ/ไม่อนุมัติ
create or replace function public.nfc_decide_topup(p_id bigint, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r public.nfc_topup_requests;
begin
  select * into r from nfc_topup_requests where id = p_id for update;
  if not found or r.status <> 'pending' then return; end if;
  update nfc_topup_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now() where id = p_id;
  if p_approve then
    update nfc_wallets set balance = balance + r.amount, updated_at = now() where id = r.wallet_id;
    insert into nfc_txns(shop, wallet_id, amount, kind, note) values (r.shop, r.wallet_id, r.amount, 'topup', 'เติมเงิน (คนขายอนุมัติ)');
  end if;
end $$;

-- ลูกค้าใหม่ได้ 500 เสมอ
create or replace function public.nfc_ensure_wallet(p_id text, p_shop text, p_name text, p_role text)
returns public.nfc_wallets language plpgsql security definer set search_path = public as $$
declare w public.nfc_wallets; v_start int := case when p_role = 'buyer' then 500 else 0 end;
begin
  select * into w from nfc_wallets where id = p_id;
  if found then
    update nfc_wallets set name = p_name,
      last_shop = case when p_role = 'buyer' and p_shop is not null then p_shop else last_shop end
      where id = p_id returning * into w;
    return w;
  end if;
  insert into nfc_wallets(id, shop, name, role, balance, last_shop)
    values (p_id, case when p_role = 'buyer' then null else p_shop end, p_name, p_role, v_start,
            case when p_role = 'buyer' then p_shop end)
    returning * into w;
  if v_start > 0 then
    insert into nfc_txns(shop, wallet_id, amount, kind, note) values (coalesce(p_shop, 'global'), p_id, v_start, 'topup', 'เงินตั้งต้นลูกค้าใหม่');
  end if;
  return w;
end $$;

-- ปิดทางเติมเงินตรง (ต้องผ่านคำขอ + อนุมัติเท่านั้น)
revoke execute on function public.nfc_topup from public, anon, authenticated;
revoke execute on function public.nfc_decide_topup, public.nfc_ensure_wallet from public, anon;
grant  execute on function public.nfc_decide_topup, public.nfc_ensure_wallet to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'nfc_topup_requests') then
    alter publication supabase_realtime add table public.nfc_topup_requests;
  end if;
end $$;

-- ===== อัปเดต 8 =====
-- NFC Shop · อัปเดต 8: ถอนเงินจากลิ้นชักร้านเข้า Wallet ส่วนตัวของคนขาย (รันซ้ำได้)
create or replace function public.nfc_withdraw(p_shop text, p_to text, p_name text, p_amount int)
returns void language plpgsql security definer set search_path = public as $$
declare v_till text := p_shop || ':shop'; v_bal int;
begin
  if p_amount <= 0 then raise exception 'BAD_AMOUNT'; end if;
  select balance into v_bal from nfc_wallets where id = v_till for update;
  if v_bal is null or v_bal < p_amount then raise exception 'NOT_ENOUGH'; end if;
  -- ถ้ายังไม่มี Wallet ส่วนตัว สร้างให้ (เริ่ม 0 ไม่ได้โบนัสลูกค้าใหม่)
  insert into nfc_wallets(id, shop, name, role, balance, last_shop) values (p_to, null, p_name, 'buyer', 0, p_shop)
    on conflict (id) do nothing;
  update nfc_wallets set balance = balance - p_amount, updated_at = now() where id = v_till;
  update nfc_wallets set balance = balance + p_amount, updated_at = now() where id = p_to;
  insert into nfc_txns(shop, wallet_id, amount, kind, note) values
    (p_shop, v_till, -p_amount, 'withdraw', 'ถอนเข้า Wallet ส่วนตัว'),
    (p_shop, p_to,    p_amount, 'withdraw', 'ถอนเงินจากร้าน');
end $$;
revoke execute on function public.nfc_withdraw from public, anon;
grant  execute on function public.nfc_withdraw to authenticated;

-- ===== อัปเดต 9 =====
-- NFC Shop · อัปเดต 9: ค่าขนมรายวัน วันละ 100 บาท เข้าทุกวัน 08:00 น. เวลาไทย (รันซ้ำได้)
alter table public.nfc_wallets add column if not exists last_daily date;

create or replace function public.nfc_claim_daily(p_wallet text)
returns int language plpgsql security definer set search_path = public as $$
declare v_today date := ((now() at time zone 'Asia/Bangkok') - interval '8 hours')::date; w public.nfc_wallets;  -- วันใหม่เริ่ม 08:00 น.
begin
  select * into w from nfc_wallets where id = p_wallet and role = 'buyer' for update;
  if not found then return 0; end if;
  if w.last_daily is not null and w.last_daily >= v_today then return 0; end if;
  update nfc_wallets set balance = balance + 100, last_daily = v_today, updated_at = now() where id = p_wallet;
  insert into nfc_txns(shop, wallet_id, amount, kind, note)
    values (coalesce(w.last_shop, 'global'), p_wallet, 100, 'daily', 'ค่าขนมประจำวัน');
  return 100;
end $$;
revoke execute on function public.nfc_claim_daily from public, anon;
grant  execute on function public.nfc_claim_daily to authenticated;

-- ===== อัปเดต 10 =====
-- NFC Shop · อัปเดต 10: ทำงานแลกเงิน (แทนการขอเติมเงิน) (รันซ้ำได้)
create table if not exists public.nfc_jobs (
  id         bigint generated always as identity primary key,
  shop       text not null references public.nfc_shops(code) on delete cascade,
  title      text not null,
  emoji      text default '💪',
  reward     int  not null check (reward > 0 and reward <= 5000),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists nfc_jobs_shop_idx on public.nfc_jobs (shop);
alter table public.nfc_jobs enable row level security;
drop policy if exists nfc_jobs_all on public.nfc_jobs;
create policy nfc_jobs_all on public.nfc_jobs for all to authenticated using (true) with check (true);

-- งานที่ลูกค้าส่งตรวจ ใช้ตาราง nfc_topup_requests เดิม (amount = ค่าจ้าง, note = ชื่องาน)
alter table public.nfc_topup_requests add column if not exists job_id bigint;

-- ส่งงาน: ค่าจ้างดึงจากงานจริง (กันแก้ตัวเลขเอง)
create or replace function public.nfc_submit_job(p_job bigint, p_wallet text, p_name text)
returns bigint language plpgsql security definer set search_path = public as $$
declare j public.nfc_jobs; v_id bigint;
begin
  select * into j from nfc_jobs where id = p_job and active;
  if not found then raise exception 'NO_JOB'; end if;
  if exists (select 1 from nfc_topup_requests where job_id = p_job and wallet_id = p_wallet and status = 'pending') then
    raise exception 'ALREADY_SENT';
  end if;
  insert into nfc_topup_requests(shop, wallet_id, buyer_name, amount, note, job_id)
    values (j.shop, p_wallet, p_name, j.reward, coalesce(j.emoji, '💪') || ' ' || j.title, j.id) returning id into v_id;
  return v_id;
end $$;

create or replace function public.nfc_decide_topup(p_id bigint, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r public.nfc_topup_requests;
begin
  select * into r from nfc_topup_requests where id = p_id for update;
  if not found or r.status <> 'pending' then return; end if;
  update nfc_topup_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now() where id = p_id;
  if p_approve then
    update nfc_wallets set balance = balance + r.amount, updated_at = now() where id = r.wallet_id;
    insert into nfc_txns(shop, wallet_id, amount, kind, note)
      values (r.shop, r.wallet_id, r.amount, 'job', 'ค่าจ้าง: ' || coalesce(r.note, 'ทำงาน'));
  end if;
end $$;

-- ลูกค้าส่งคำขอเองตรงๆ ไม่ได้แล้ว ต้องผ่าน nfc_submit_job
drop policy if exists nfc_topreq_insert on public.nfc_topup_requests;
revoke execute on function public.nfc_submit_job, public.nfc_decide_topup from public, anon;
grant  execute on function public.nfc_submit_job, public.nfc_decide_topup to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'nfc_jobs') then
    alter publication supabase_realtime add table public.nfc_jobs;
  end if;
end $$;

-- ===== อัปเดต 11 (cleanup; การล้างข้อมูลอยู่ในไฟล์ update-11-reset-cleanup.sql) =====
drop table if exists public.nfc_saves;
drop table if exists public.nfc_scores;
alter table public.nfc_shops drop column if exists allow_self_topup;
alter table public.nfc_shops drop column if exists start_balance;
drop function if exists public.nfc_topup(text, int, text);

-- ===== อัปเดต 12 =====
-- NFC Shop · อัปเดต 12: ตั้งเวลาเปิด-ปิดร้านอัตโนมัติ (เวลาไทย, รองรับเปิดข้ามเที่ยงคืน) (รันซ้ำได้)
alter table public.nfc_shops add column if not exists sched_on    boolean not null default false;
alter table public.nfc_shops add column if not exists sched_open  time not null default '08:00';
alter table public.nfc_shops add column if not exists sched_close time not null default '17:00';

-- ร้านเปิดอยู่ไหม: ตั้งเวลาไว้ → ดูตามเวลา, ไม่ได้ตั้ง → ต้องกดเปิดร้านและเครื่องคนขายยังออนไลน์
create or replace function public.nfc_shop_is_open(p_shop text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when s.sched_on then
        case when s.sched_open <= s.sched_close
             then (now() at time zone 'Asia/Bangkok')::time >= s.sched_open and (now() at time zone 'Asia/Bangkok')::time < s.sched_close
             else (now() at time zone 'Asia/Bangkok')::time >= s.sched_open or  (now() at time zone 'Asia/Bangkok')::time < s.sched_close
        end
      else s.is_open and s.last_seen > now() - interval '3 minutes'
    end
    from nfc_shops s where s.code = p_shop), false);
$$;

create or replace function public.nfc_place_order(p_shop text, p_buyer text, p_buyer_name text, p_items jsonb, p_total int, p_status text default 'ordered')
returns bigint language plpgsql security definer set search_path = public as $$
declare v_bal int; v_unpaid int; v_id bigint;
begin
  if p_total <= 0 then raise exception 'BAD_TOTAL'; end if;
  if p_buyer is null then raise exception 'NO_WALLET'; end if;
  if not public.nfc_shop_is_open(p_shop) then raise exception 'SHOP_CLOSED'; end if;
  select balance into v_bal from nfc_wallets where id = p_buyer for update;
  if v_bal is null then raise exception 'NO_WALLET'; end if;
  select coalesce(sum(total), 0) into v_unpaid from nfc_orders where buyer_id = p_buyer and status in ('ordered','served','billing');
  if v_bal < v_unpaid + p_total then raise exception 'NOT_ENOUGH'; end if;
  insert into nfc_orders(shop, buyer_id, buyer_name, items, total, status)
    values (p_shop, p_buyer, p_buyer_name, p_items, p_total, 'ordered') returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.nfc_shop_is_open, public.nfc_place_order from public, anon;
grant  execute on function public.nfc_shop_is_open, public.nfc_place_order to authenticated;

-- ===== อัปเดต 13 =====
-- NFC Shop · อัปเดต 13: คนขายรับเงินได้ "หลังลูกค้ากดเรียกเก็บเงิน" เท่านั้น (รันซ้ำได้)
create or replace function public.nfc_confirm_payment(p_id bigint)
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
revoke execute on function public.nfc_confirm_payment from public, anon;
grant  execute on function public.nfc_confirm_payment to authenticated;

-- ===== อัปเดต 14 =====
-- NFC Shop · อัปเดต 14: ห้ามซื้อของร้านตัวเอง (รันซ้ำได้)
create or replace function public.nfc_place_order(p_shop text, p_buyer text, p_buyer_name text, p_items jsonb, p_total int, p_status text default 'ordered')
returns bigint language plpgsql security definer set search_path = public as $$
declare v_bal int; v_unpaid int; v_id bigint; v_owner text;
begin
  if p_total <= 0 then raise exception 'BAD_TOTAL'; end if;
  if p_buyer is null then raise exception 'NO_WALLET'; end if;
  if not public.nfc_shop_is_open(p_shop) then raise exception 'SHOP_CLOSED'; end if;
  select owner_device into v_owner from nfc_shops where code = p_shop;
  if v_owner is not null and p_buyer = 'buyer:' || v_owner then raise exception 'OWN_SHOP'; end if;
  select balance into v_bal from nfc_wallets where id = p_buyer for update;
  if v_bal is null then raise exception 'NO_WALLET'; end if;
  select coalesce(sum(total), 0) into v_unpaid from nfc_orders where buyer_id = p_buyer and status in ('ordered','served','billing');
  if v_bal < v_unpaid + p_total then raise exception 'NOT_ENOUGH'; end if;
  insert into nfc_orders(shop, buyer_id, buyer_name, items, total, status)
    values (p_shop, p_buyer, p_buyer_name, p_items, p_total, 'ordered') returning id into v_id;
  return v_id;
end $$;
revoke execute on function public.nfc_place_order from public, anon;
grant  execute on function public.nfc_place_order to authenticated;

-- ===== อัปเดต 15 =====
-- NFC Shop · อัปเดต 15: รูปเมนูละเอียดสำหรับซูม (รันซ้ำได้)
-- รูปย่อ 360px ยังเก็บในตารางเหมือนเดิม (โหลดเร็ว) · รูปละเอียด 1600px เก็บเป็นไฟล์ใน Storage แล้วเก็บลิงก์ไว้ที่ image_hd
alter table public.nfc_products add column if not exists image_hd text;

-- ที่เก็บไฟล์รูป: ใครก็เปิดดูได้ (ลิงก์สาธารณะ) · อัปโหลด/ลบได้เฉพาะคนที่ล็อกอิน · ไฟล์ละไม่เกิน 3MB
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nfc-images', 'nfc-images', true, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists nfc_images_upload on storage.objects;
drop policy if exists nfc_images_delete on storage.objects;
create policy nfc_images_upload on storage.objects for insert to authenticated with check (bucket_id = 'nfc-images');
create policy nfc_images_delete on storage.objects for delete to authenticated using (bucket_id = 'nfc-images' and owner = auth.uid());

-- ===== อัปเดต 16 =====
-- NFC Shop · อัปเดต 16: 1 อีเมล = 1 คน = 1 ร้าน = 1 Wallet (ใช้ได้ทุกเครื่อง) · รันซ้ำได้
-- เครื่องแรกที่เข้าระบบหลังอัปเดต จะกลายเป็น "ตัวตน" ของอีเมลนั้น (ร้านและ Wallet ของเครื่องนั้นเป็นของบัญชี)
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

-- ผูกบัญชี: มีแล้วคืนของเดิม · ยังไม่มีใช้รหัสเครื่องนี้ (ถ้ารหัสนี้มีบัญชีอื่นใช้แล้ว สร้างรหัสใหม่)
create or replace function public.nfc_claim_account(p_device text, p_name text default null, p_avatar text default null)
returns public.nfc_accounts language plpgsql security definer set search_path = public as $$
declare a public.nfc_accounts; v_id text := nullif(trim(p_device), '');
begin
  if auth.uid() is null then raise exception 'NOT_AUTH'; end if;
  select * into a from nfc_accounts where user_id = auth.uid();
  if found then return a; end if;
  if v_id is null or exists (select 1 from nfc_accounts where device_id = v_id) then v_id := gen_random_uuid()::text; end if;
  insert into nfc_accounts(user_id, device_id, name, avatar) values (auth.uid(), v_id, p_name, p_avatar) returning * into a;
  return a;
end $$;

create or replace function public.nfc_update_account(p_name text, p_avatar text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_AUTH'; end if;
  update nfc_accounts set name = coalesce(nullif(trim(p_name), ''), name), avatar = p_avatar where user_id = auth.uid();
end $$;

revoke execute on function public.nfc_claim_account(text, text, text) from public, anon;
revoke execute on function public.nfc_update_account(text, text) from public, anon;
grant  execute on function public.nfc_claim_account(text, text, text) to authenticated;
grant  execute on function public.nfc_update_account(text, text) to authenticated;

-- ===== อัปเดต 17 =====
-- NFC Shop · อัปเดต 17: ให้แอปดูรายชื่อไฟล์รูปได้ เพื่อใช้ปุ่ม 🧹 ลบไฟล์รูปที่ไม่ได้ใช้แล้ว (รันซ้ำได้)
-- หมายเหตุ: ห้ามลบไฟล์ด้วย DELETE FROM storage.objects — Supabase จะลบแค่แถว แต่ไฟล์จริงค้างอยู่
--          ให้ลบผ่านปุ่มในแอป หรือหน้า Storage ของ Supabase แทน
drop policy if exists nfc_images_list on storage.objects;
create policy nfc_images_list on storage.objects for select to authenticated using (bucket_id = 'nfc-images');

-- ===== อัปเดต 18 =====
-- NFC Shop · อัปเดต 18: ลายนิ้วมือรูป (hash) ให้แอปรู้ว่ารูปเปลี่ยนไหม โดยไม่ต้องดาวน์โหลดรูป (รันซ้ำได้)
-- แอปเก็บรูปไว้ในเครื่อง แล้วโหลดใหม่เฉพาะรูปที่ hash เปลี่ยน → ประหยัด egress มาก
alter table public.nfc_products add column if not exists img_hash    text generated always as (md5(coalesce(image, ''))) stored;
alter table public.nfc_shops    add column if not exists logo_hash   text generated always as (md5(coalesce(logo, '') || '|' || coalesce(owner_avatar, ''))) stored;
alter table public.nfc_wallets  add column if not exists avatar_hash text generated always as (md5(coalesce(avatar, ''))) stored;

-- ===== อัปเดต 19 =====
-- NFC Shop · อัปเดต 19: เสิร์ฟครบ 2 นาที → เรียกเก็บเงินและรับเงินเข้าร้านอัตโนมัติ (รันซ้ำได้ ไม่ลบข้อมูล)
-- ออเดอร์ที่เสิร์ฟไปแล้วก่อนรันไฟล์นี้ ไม่ถูกเก็บเงินเอง ใช้ปุ่มเดิมต่อได้
alter table public.nfc_orders add column if not exists served_at timestamptz;

-- เวลาเสิร์ฟใช้นาฬิกาของฐานข้อมูล แอปแก้เองไม่ได้
create or replace function public.nfc_orders_served_at()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.served_at := null;
  elsif new.status = 'served' and old.status = 'ordered' then new.served_at := now();
  else new.served_at := old.served_at;
  end if;
  return new;
end $$;
drop trigger if exists nfc_orders_served_at on public.nfc_orders;
create trigger nfc_orders_served_at before insert or update on public.nfc_orders
  for each row execute function public.nfc_orders_served_at();

-- คืนค่า: 0 = จบแล้ว · มากกว่า 0 = เหลืออีกกี่วินาที · -1 = เงินลูกค้าไม่พอ (ค้างไว้ที่ "เรียกเก็บเงิน")
-- เรียกซ้ำหรือเรียกพร้อมกันหลายเครื่องได้ ตัดเงินครั้งเดียว
create or replace function public.nfc_auto_pay(p_id bigint)
returns int language plpgsql security definer set search_path = public as $$
declare o public.nfc_orders; v_bal int;
begin
  select * into o from nfc_orders where id = p_id for update;
  if not found or o.served_at is null or o.status not in ('served','billing') then return 0; end if;
  if now() < o.served_at + interval '2 minutes' then
    return greatest(1, ceil(extract(epoch from o.served_at + interval '2 minutes' - now())))::int;
  end if;
  if o.status = 'served' then update nfc_orders set status = 'billing' where id = p_id; end if;
  select balance into v_bal from nfc_wallets where id = o.buyer_id for update;
  if coalesce(v_bal, 0) < o.total then return -1; end if;
  perform nfc_confirm_payment(p_id);
  return 0;
end $$;
revoke execute on function public.nfc_auto_pay(bigint) from public, anon;
grant  execute on function public.nfc_auto_pay(bigint) to authenticated;

-- ===== อัปเดต 20 =====
-- NFC Shop · อัปเดต 20: ลูกค้ายกเลิกออเดอร์เองได้ เฉพาะตอนร้านยังไม่เสิร์ฟ (รันซ้ำได้ ไม่ลบข้อมูล)
-- ล็อกแถวก่อนเช็กสถานะ: ถ้าร้านกดเสิร์ฟพร้อมกัน จะสำเร็จแค่ฝั่งเดียว
-- คืนสถานะล่าสุดของออเดอร์: 'cancelled' = ยกเลิกแล้ว · อย่างอื่น = ยกเลิกไม่ได้
create or replace function public.nfc_buyer_cancel_order(p_id bigint)
returns text language plpgsql security definer set search_path = public as $$
declare o public.nfc_orders; v_device text;
begin
  select * into o from nfc_orders where id = p_id for update;
  if not found then return null; end if;
  if to_regclass('public.nfc_accounts') is not null then   -- มีบัญชีแล้ว (อัปเดต 16) → ยกเลิกได้เฉพาะออเดอร์ของตัวเอง
    select device_id into v_device from nfc_accounts where user_id = auth.uid();
    if v_device is not null and o.buyer_id is distinct from 'buyer:' || v_device then raise exception 'NOT_YOUR_ORDER'; end if;
  end if;
  if o.status <> 'ordered' then return o.status; end if;
  update nfc_orders set status = 'cancelled' where id = p_id;
  return 'cancelled';
end $$;
revoke execute on function public.nfc_buyer_cancel_order(bigint) from public, anon;
grant  execute on function public.nfc_buyer_cancel_order(bigint) to authenticated;

-- ===== อัปเดต 21 =====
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

-- ===== อัปเดต 25 =====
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
