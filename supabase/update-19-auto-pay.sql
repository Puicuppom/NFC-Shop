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
