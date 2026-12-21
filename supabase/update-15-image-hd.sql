-- NFC Shop · อัปเดต 15: รูปเมนูละเอียดสำหรับซูม (รันซ้ำได้)
-- รูปย่อ 360px ยังเก็บในตารางเหมือนเดิม (โหลดเร็ว) · รูปละเอียด 1600px เก็บเป็นไฟล์ใน Storage แล้วเก็บลิงก์ไว้ที่ image_hd
alter table public.nfc_products add column if not exists image_hd text;

-- ที่เก็บไฟล์รูป: ใครก็เปิดดูได้ (ลิงก์สาธารณะ) · อัปโหลด/ลบได้เฉพาะคนที่ล็อกอิน · ไฟล์ละไม่เกิน 3MB
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nfc-images', 'nfc-images', true, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists nfc_images_upload on storage.objects;
drop policy if exists nfc_images_delete on storage.objects;
create policy nfc_images_upload on storage.objects for insert to authenticated with check (bucket_id = 'nfc-images');
create policy nfc_images_delete on storage.objects for delete to authenticated using (bucket_id = 'nfc-images' and owner = auth.uid());
