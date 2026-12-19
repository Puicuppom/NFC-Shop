// ใส่ค่าจาก Supabase → Project Settings → API (ใช้ Project เดียวกับ PuiJod ได้)
// anon key เป็นคีย์สาธารณะ ใส่ในฝั่งเว็บได้ (ข้อมูลถูกคุมด้วย RLS ใน supabase/schema.sql)
window.NFC_CONFIG = {
  SUPABASE_URL: 'https://YOUR_PROJECT.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR_ANON_KEY',
};
