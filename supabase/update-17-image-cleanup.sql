-- NFC Shop · อัปเดต 17: ให้แอปดูรายชื่อไฟล์รูปได้ เพื่อใช้ปุ่ม 🧹 ลบไฟล์รูปที่ไม่ได้ใช้แล้ว (รันซ้ำได้)
-- หมายเหตุ: ห้ามลบไฟล์ด้วย DELETE FROM storage.objects — Supabase จะลบแค่แถว แต่ไฟล์จริงค้างอยู่
--          ให้ลบผ่านปุ่มในแอป หรือหน้า Storage ของ Supabase แทน
drop policy if exists nfc_images_list on storage.objects;
create policy nfc_images_list on storage.objects for select to authenticated using (bucket_id = 'nfc-images');
