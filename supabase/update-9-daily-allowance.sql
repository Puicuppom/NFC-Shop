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
