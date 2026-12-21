-- ดูอย่างเดียว (ไม่ลบอะไร): ไฟล์รูปใน nfc-images ที่ไม่มีเมนูไหนใช้แล้ว
select o.name as file, pg_size_pretty(coalesce((o.metadata->>'size')::bigint, 0)) as size, o.created_at
from storage.objects o
where o.bucket_id = 'nfc-images'
  and not exists (select 1 from public.nfc_products p where p.image_hd like '%/nfc-images/' || o.name)
order by o.created_at;
