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
