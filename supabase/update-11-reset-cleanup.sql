-- NFC Shop · อัปเดต 11: ล้างข้อมูลทั้งหมด + ลบตาราง/คอลัมน์/ฟังก์ชันที่ไม่ใช้แล้ว
-- ⚠️ ลบข้อมูลร้าน เมนู Wallet ออเดอร์ ประวัติ งาน ทั้งหมดแบบกู้คืนไม่ได้  (ไม่แตะตารางของ PuiJod / แอปอื่น)

-- 1) ล้างข้อมูล NFC ทั้งหมด และรีเซ็ตเลขลำดับ (เลขออเดอร์เริ่ม #1 ใหม่)
truncate table public.nfc_txns, public.nfc_orders, public.nfc_topup_requests,
               public.nfc_jobs, public.nfc_products, public.nfc_wallets, public.nfc_shops
  restart identity cascade;

-- 2) ลบตารางมินิเกมที่ไม่ใช้แล้ว (มินิเกมเก็บคะแนนในเครื่องแทน)
drop table if exists public.nfc_saves;
drop table if exists public.nfc_scores;

-- 3) ลบคอลัมน์ที่เลิกใช้ (เติมเงินเอง / เงินตั้งต้นตั้งค่าได้)
alter table public.nfc_shops drop column if exists allow_self_topup;
alter table public.nfc_shops drop column if exists start_balance;

-- 4) ลบฟังก์ชันเติมเงินตรงที่เลิกใช้ (ตอนนี้ใช้ ค่าขนมรายวัน + ทำงานแลกเงิน)
drop function if exists public.nfc_topup(text, int, text);
