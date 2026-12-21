-- NFC Shop · อัปเดต 18: ลายนิ้วมือรูป (hash) ให้แอปรู้ว่ารูปเปลี่ยนไหม โดยไม่ต้องดาวน์โหลดรูป (รันซ้ำได้)
-- แอปเก็บรูปไว้ในเครื่อง แล้วโหลดใหม่เฉพาะรูปที่ hash เปลี่ยน → ประหยัด egress มาก
alter table public.nfc_products add column if not exists img_hash    text generated always as (md5(coalesce(image, ''))) stored;
alter table public.nfc_shops    add column if not exists logo_hash   text generated always as (md5(coalesce(logo, '') || '|' || coalesce(owner_avatar, ''))) stored;
alter table public.nfc_wallets  add column if not exists avatar_hash text generated always as (md5(coalesce(avatar, ''))) stored;
