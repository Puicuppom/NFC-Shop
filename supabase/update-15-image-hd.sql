-- NFC Shop · อัปเดต 15: เก็บรูปเมนูความละเอียดสูงไว้สำหรับซูม (รันซ้ำได้)
alter table public.nfc_products add column if not exists image_hd text;   -- รูปละเอียด ~1280px โหลดเฉพาะตอนกดซูม
