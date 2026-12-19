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
