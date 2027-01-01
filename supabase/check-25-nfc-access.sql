-- NFC Shop · ตรวจสิทธิ์หลังรันอัปเดต 25 (ดูอย่างเดียว ไม่แก้อะไร รันกี่ครั้งก็ได้ ต้องเคยรันอัปเดต 16 หรือ 25)
-- ทุกแถว "1 กฎ" ควรขึ้น ✅ · แถว "2 ร้าน" บอกว่าร้านไหนผูกกับอีเมลแล้ว
with pol as (
  select schemaname, tablename, policyname, cmd, coalesce(qual, '') || ' ' || coalesce(with_check, '') as rule,
         coalesce(roles::text, '') ~ '(anon|public)' as anyone
  from pg_policies
  where (schemaname = 'public' and tablename like 'nfc\_%')
     or (schemaname = 'storage' and tablename = 'objects' and coalesce(qual, '') || coalesce(with_check, '') like '%nfc-images%')
), fn as (
  select p.oid, p.proname, p.prosrc from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'nfc\_%'
), want(t, readable) as (values ('nfc_shops', true), ('nfc_products', true), ('nfc_jobs', true),
  ('nfc_wallets', false), ('nfc_orders', false), ('nfc_txns', false), ('nfc_topup_requests', false), ('nfc_accounts', false)
), owned as (
  select s.code, s.name, a.user_id,
    (select u.email from auth.users u where u.id = a.user_id) as email,
    (select string_agg(distinct u.email, ', ') from storage.objects o join auth.users u on u.id = o.owner
      where o.bucket_id = 'nfc-images' and split_part(o.name, '/', 1) = s.code) as guess
  from public.nfc_shops s
  left join public.nfc_accounts a on 'S' || upper(left(replace(a.device_id, '-', ''), 7)) = s.code
)
select '1 กฎ' as หมวด, case when to_regclass('public.' || t) is null then '❌' 
         when not (select relrowsecurity from pg_class where oid = to_regclass('public.' || t)) then '❌'
         when exists (select 1 from pol where tablename = t and (anyone or (rule !~ 'nfc_my_|auth\.uid' and not (readable and cmd = 'SELECT')))) then '❌'
         else '✅' end as ผล,
       t as รายการ,
       case when to_regclass('public.' || t) is null then 'ยังไม่มีตารางนี้ ต้องรันอัปเดต 25'
            when readable then 'ทุกบัญชีดูได้ แก้ได้เฉพาะเจ้าของร้าน' else 'เห็นเฉพาะคนที่เกี่ยวข้อง' end as ควรเป็น
from want
union all
select '1 กฎ', case when count(*) = 3 and bool_and(rule like '%nfc_my_shop%') then '✅' else '❌' end, 'ไฟล์รูป nfc-images', 'อัปโหลดและลบได้เฉพาะโฟลเดอร์ร้านตัวเอง'
from pol where schemaname = 'storage'
union all
select '1 กฎ', case when count(fn.oid) > 0 and bool_and(fn.prosrc ~ 'nfc_my_') and not bool_or(has_function_privilege('anon', fn.oid, 'execute')) then '✅' else '❌' end, w.n, 'เช็กว่าคนกดเป็นเจ้าของ'
from unnest(array['nfc_ensure_wallet','nfc_set_avatar','nfc_place_order','nfc_confirm_payment','nfc_auto_pay','nfc_cancel_order',
  'nfc_buyer_cancel_order','nfc_claim_daily','nfc_withdraw','nfc_submit_job','nfc_decide_topup']) w(n) left join fn on fn.proname = w.n group by w.n
union all
select '1 กฎ', case when count(fn.oid) > 0 and bool_and(prosrc ~ 'v_old') then '✅' else '❌' end, 'nfc_claim_account', 'บัญชีใหม่สวมร้านคนอื่นไม่ได้' from (select 1) x left join fn on proname = 'nfc_claim_account'
union all
select '1 กฎ', case when has_column_privilege('authenticated', 'public.nfc_orders', 'total', 'update') then '❌' else '✅' end, 'ยอดเงินในออเดอร์', 'แก้จากแอปไม่ได้'
union all
select '2 ร้าน', case when user_id is null then '⏳' else '✅' end, code || ' · ' || name,
       case when user_id is not null then 'เจ้าของ: ' || coalesce(email, '?')
            else 'ยังไม่ผูกกับอีเมล ให้เปิดแอปจากเครื่องที่ใช้ร้านนี้' || coalesce(' · น่าจะเป็นของ ' || guess, '') end
from owned
order by 1, 2 desc, 3;
