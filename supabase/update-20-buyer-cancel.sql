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
