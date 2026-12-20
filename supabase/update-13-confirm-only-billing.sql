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
