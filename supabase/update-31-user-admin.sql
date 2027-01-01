-- NFC Shop · อัปเดต 31: หน้าจัดการสมาชิกในแอป (⚙️ ตั้งค่า > จัดการสมาชิก) เฉพาะผู้ดูแล
-- ต้องรันอัปเดต 25 และ 27 มาก่อน · รันซ้ำได้ · ไฟล์นี้ไม่ลบข้อมูลอะไร การลบเกิดเมื่อกดลบในแอปเท่านั้น
-- ผู้ดูแล = แถว app "ผู้ดูแล" ในตาราง app_access แก้ได้จากหน้า Supabase เท่านั้น
-- ถ้ารันอัปเดต 25 ซ้ำ ให้รันไฟล์นี้ตามอีกครั้ง
begin;

do $$
begin
  if to_regclass('public.app_access') is null or to_regprocedure('public.nfc_my_shop()') is null then
    raise exception 'ต้องรันอัปเดต 25 และ 27 ก่อน (ยังไม่ได้แก้อะไร)';
  end if;
end $$;

/* ---------- 1) ใครเป็นผู้ดูแล ---------- */
alter table public.app_access drop constraint if exists app_access_app_check;
alter table public.app_access add constraint app_access_app_check check (app in
  ('NFC', 'PUIJOD', 'InvestMan', 'Stock-Invest', 'PuiHomeTax', 'Promptpay', 'MilkRecorder', 'SweetTime', 'StudyCouse', 'ผู้ดูแล'));
alter table public.app_access drop constraint if exists app_access_admin_check;
alter table public.app_access add constraint app_access_admin_check check (not (app = 'ผู้ดูแล' and email = 'ทุกคน'));
-- เพิ่มผู้ดูแลเองที่ Table Editor > app_access: app = ผู้ดูแล, email = อีเมลของผู้ดูแล (ไม่ใส่อีเมลใน repo)

-- ต้องเป็นอีเมลที่ระบุชื่อไว้เท่านั้น ไม่ใช้กฎ "ทุกคน"
create or replace function public.nfc_admin_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u join public.app_access a on a.email = lower(u.email)
    where u.id = auth.uid() and a.app = 'ผู้ดูแล' and u.email_confirmed_at is not null);
$$;

/* ---------- 2) ใครมีข้อมูลในแอปอื่น (บัญชีใช้ร่วมกันทุกแอป) ---------- */
create or replace function public.nfc_admin_other_data()
returns table (uid text, app text) language plpgsql stable security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select c.table_name::text as t, c.column_name::text as c,
      coalesce((select m.app from public.app_access_tables() m where m.tbl = c.table_name limit 1),
        case when c.table_name like 'milk\_%' or c.table_name in ('push_subs', 'push_config') then 'MilkRecorder'
             when c.table_name like 'sweet\_%' then 'SweetTime'
             when c.table_name like 'study\_%' then 'StudyCouse' else c.table_name::text end) as a
    from information_schema.columns c join information_schema.tables b
      on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and c.table_name not like 'nfc\_%'
      and c.column_name in ('user_id', 'owner', 'owner_id', 'creator_id', 'invitee_id', 'created_by')
  loop
    return query execute format('select distinct %I::text, %L::text from public.%I where %I is not null', r.c, r.a, r.t, r.c);
  end loop;
  return query select distinct o.owner::text, 'ไฟล์ใน ' || o.bucket_id from storage.objects o
    where o.owner is not null and o.bucket_id <> 'nfc-images';
end $$;

/* ---------- 3) รายชื่อผู้ใช้ (ไม่ส่งรูป ประหยัดเน็ต) ---------- */
create or replace function public.nfc_admin_users()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if not public.nfc_admin_ok() then raise exception 'NOT_ADMIN'; end if;
  with other as materialized (
    select d.uid, jsonb_agg(distinct d.app) as apps from public.nfc_admin_other_data() d group by d.uid
  ), acc as (
    select u.id, u.email::text as email, u.created_at, u.last_sign_in_at, a.name,
      public.nfc_shop_code(a.device_id) as code, 'buyer:' || a.device_id as wallet
    from auth.users u left join public.nfc_accounts a on a.user_id = u.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'email', c.email, 'name', c.name, 'created_at', c.created_at, 'last_at', c.last_sign_in_at,
      'code', c.code, 'shop', s.name, 'menus', (select count(*) from public.nfc_products p where p.shop = c.code),
      'wallet', (select w.balance from public.nfc_wallets w where w.id = c.wallet),
      'till', (select w.balance from public.nfc_wallets w where w.id = c.code || ':shop'),
      'orders', (select count(*) from public.nfc_orders o where o.shop = c.code or o.buyer_id = c.wallet),
      'open', (select count(*) from public.nfc_orders o where (o.shop = c.code or o.buyer_id = c.wallet) and o.status in ('ordered', 'served', 'billing')),
      'other', coalesce(o.apps, '[]'::jsonb),
      'access', coalesce((select jsonb_agg(x.app order by x.app) from public.app_access x where x.email = lower(c.email)), '[]'::jsonb),
      'me', c.id = auth.uid(),
      'admin', exists (select 1 from public.app_access x where x.app = 'ผู้ดูแล' and x.email = lower(c.email))
    ) order by c.created_at desc), '[]'::jsonb) into v
  from acc c left join public.nfc_shops s on s.code = c.code left join other o on o.uid = c.id::text;
  return v;
end $$;

/* ---------- 4) ลบผู้ใช้ ---------- */
-- p_check = true: ตรวจอย่างเดียวว่าลบได้ไหม แล้วคืนรหัสร้าน (แอปใช้ลบไฟล์รูปก่อน)
-- ลบ: บัญชี ร้าน เมนู งาน Wallet ประวัติเงินของคนนี้ และชื่อใน app_access · เก็บ: ออเดอร์ที่ทำกับคนอื่น และเงินของคนอื่น
create or replace function public.nfc_admin_delete_user(p_user uuid, p_email text, p_check boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare v_email text; v_dev text; v_shop text; v_wallet text; v_other text;
begin
  if not public.nfc_admin_ok() then raise exception 'NOT_ADMIN'; end if;
  perform pg_advisory_xact_lock(hashtext('nfc_claim_account'));
  select lower(u.email) into v_email from auth.users u where u.id = p_user;
  if v_email is null or v_email is distinct from lower(p_email) then raise exception 'NO_USER'; end if;
  if p_user = auth.uid() or exists (select 1 from public.app_access a where a.app = 'ผู้ดูแล' and a.email = v_email) then
    raise exception 'IS_ADMIN';
  end if;
  select string_agg(distinct d.app, ', ') into v_other from public.nfc_admin_other_data() d where d.uid = p_user::text;
  if v_other is not null then raise exception 'HAS_OTHER_DATA: %', v_other; end if;

  select a.device_id into v_dev from public.nfc_accounts a where a.user_id = p_user;
  v_shop := public.nfc_shop_code(v_dev);
  v_wallet := 'buyer:' || v_dev;
  if p_check then return v_shop; end if;

  -- ออเดอร์ที่ยังไม่จ่าย: ยกเลิก (ยังไม่ได้ตัดเงิน) และแจ้งอีกฝ่ายก่อนชื่อร้านหายไป
  update public.nfc_orders set status = 'cancelled'
    where (shop = v_shop or buyer_id = v_wallet) and status in ('ordered', 'served', 'billing');
  set constraints all immediate;

  delete from public.nfc_topup_requests where shop = v_shop or (wallet_id = v_wallet and status = 'pending');
  update public.nfc_wallets set last_shop = null where last_shop = v_shop;
  delete from public.nfc_txns where wallet_id in (v_wallet, v_shop || ':shop');
  delete from public.nfc_wallets where id in (v_wallet, v_shop || ':shop');
  delete from public.nfc_shops where code = v_shop;      -- เมนูและงานถูกลบตาม
  delete from public.app_access where email = v_email;   -- กันคนอื่นสมัครด้วยอีเมลนี้แล้วได้สิทธิ์เดิม
  delete from auth.users where id = p_user;              -- การผูกบัญชีและแจ้งเตือนถูกลบตาม
  return v_shop;
end $$;

revoke all on function public.nfc_admin_ok(), public.nfc_admin_other_data(), public.nfc_admin_users(),
  public.nfc_admin_delete_user(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.nfc_admin_ok(), public.nfc_admin_users(),
  public.nfc_admin_delete_user(uuid, text, boolean) to authenticated;

/* ---------- 5) ไฟล์รูป: เจ้าของร้านเหมือนเดิม + ผู้ดูแลลบรูปของร้านที่ถูกลบได้ ---------- */
drop policy if exists nfc_images_delete on storage.objects;
drop policy if exists nfc_images_list   on storage.objects;
create policy nfc_images_delete on storage.objects for delete to authenticated
  using (bucket_id = 'nfc-images' and (split_part(name, '/', 1) = (select public.nfc_my_shop()) or (select public.nfc_admin_ok())));
create policy nfc_images_list on storage.objects for select to authenticated
  using (bucket_id = 'nfc-images' and (split_part(name, '/', 1) = (select public.nfc_my_shop()) or (select public.nfc_admin_ok())));

notify pgrst, 'reload schema';
commit;

-- ผลตรวจ: ต้องเป็น ✅ ทุกแถว
select case when count(u.id) > 0 then '✅' else '❌' end as "ผล", 'ผู้ดูแล' as "รายการ",
       coalesce(string_agg(a.email, ', '), 'ยังไม่มี เพิ่มแถว app = ผู้ดูแล ใน app_access') as "รายละเอียด"
from public.app_access a left join auth.users u on lower(u.email) = a.email and u.email_confirmed_at is not null
where a.app = 'ผู้ดูแล'
union all
select case when count(*) = 3 and not bool_or(has_function_privilege('anon', oid, 'execute')) then '✅' else '❌' end,
       'ฟังก์ชันจัดการผู้ใช้', 'คนที่ไม่ล็อกอินเรียกไม่ได้'
from pg_proc where pronamespace = 'public'::regnamespace and proname in ('nfc_admin_ok', 'nfc_admin_users', 'nfc_admin_delete_user')
union all
select case when has_table_privilege(current_user, 'auth.users', 'delete') then '✅' else '❌' end, 'สิทธิ์ลบบัญชี', 'ฐานข้อมูลอนุญาตให้ลบบัญชีได้';
