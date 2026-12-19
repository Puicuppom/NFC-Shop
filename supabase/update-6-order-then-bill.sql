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
