-- NFC Shop · อัปเดต 3: โลโก้ร้าน (รันซ้ำได้)
alter table public.nfc_shops add column if not exists logo text;  -- รูปย่อ data URL
