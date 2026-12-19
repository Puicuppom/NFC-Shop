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
