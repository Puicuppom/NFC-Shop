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
