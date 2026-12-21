-- NFC Shop · อัปเดต 16: 1 อีเมล = 1 คน = 1 ร้าน = 1 Wallet (ใช้ได้ทุกเครื่อง) · รันซ้ำได้
-- เครื่องแรกที่เข้าระบบหลังอัปเดต จะกลายเป็น "ตัวตน" ของอีเมลนั้น (ร้านและ Wallet ของเครื่องนั้นเป็นของบัญชี)
create table if not exists public.nfc_accounts (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  device_id  text not null unique,          -- รหัสตัวตนที่ใช้ทำรหัสร้าน (S…) และ Wallet (buyer:…)
  name       text,
  avatar     text,
  created_at timestamptz not null default now()
);
alter table public.nfc_accounts enable row level security;
drop policy if exists nfc_accounts_own on public.nfc_accounts;
create policy nfc_accounts_own on public.nfc_accounts for select to authenticated using (user_id = auth.uid());

-- ผูกบัญชี: มีแล้วคืนของเดิม · ยังไม่มีใช้รหัสเครื่องนี้ (ถ้ารหัสนี้มีบัญชีอื่นใช้แล้ว สร้างรหัสใหม่)
create or replace function public.nfc_claim_account(p_device text, p_name text default null, p_avatar text default null)
returns public.nfc_accounts language plpgsql security definer set search_path = public as $$
declare a public.nfc_accounts; v_id text := nullif(trim(p_device), '');
begin
  if auth.uid() is null then raise exception 'NOT_AUTH'; end if;
  select * into a from nfc_accounts where user_id = auth.uid();
  if found then return a; end if;
  if v_id is null or exists (select 1 from nfc_accounts where device_id = v_id) then v_id := gen_random_uuid()::text; end if;
  insert into nfc_accounts(user_id, device_id, name, avatar) values (auth.uid(), v_id, p_name, p_avatar) returning * into a;
  return a;
end $$;

create or replace function public.nfc_update_account(p_name text, p_avatar text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_AUTH'; end if;
  update nfc_accounts set name = coalesce(nullif(trim(p_name), ''), name), avatar = p_avatar where user_id = auth.uid();
end $$;

revoke execute on function public.nfc_claim_account(text, text, text) from public, anon;
revoke execute on function public.nfc_update_account(text, text) from public, anon;
grant  execute on function public.nfc_claim_account(text, text, text) to authenticated;
grant  execute on function public.nfc_update_account(text, text) to authenticated;
