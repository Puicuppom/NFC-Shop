-- NFC Shop · อัปเดต 10: ทำงานแลกเงิน (แทนการขอเติมเงิน) (รันซ้ำได้)
create table if not exists public.nfc_jobs (
  id         bigint generated always as identity primary key,
  shop       text not null references public.nfc_shops(code) on delete cascade,
  title      text not null,
  emoji      text default '💪',
  reward     int  not null check (reward > 0 and reward <= 5000),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists nfc_jobs_shop_idx on public.nfc_jobs (shop);
alter table public.nfc_jobs enable row level security;
drop policy if exists nfc_jobs_all on public.nfc_jobs;
create policy nfc_jobs_all on public.nfc_jobs for all to authenticated using (true) with check (true);

-- งานที่ลูกค้าส่งตรวจ ใช้ตาราง nfc_topup_requests เดิม (amount = ค่าจ้าง, note = ชื่องาน)
alter table public.nfc_topup_requests add column if not exists job_id bigint;

-- ส่งงาน: ค่าจ้างดึงจากงานจริง (กันแก้ตัวเลขเอง)
create or replace function public.nfc_submit_job(p_job bigint, p_wallet text, p_name text)
returns bigint language plpgsql security definer set search_path = public as $$
declare j public.nfc_jobs; v_id bigint;
begin
  select * into j from nfc_jobs where id = p_job and active;
  if not found then raise exception 'NO_JOB'; end if;
  if exists (select 1 from nfc_topup_requests where job_id = p_job and wallet_id = p_wallet and status = 'pending') then
    raise exception 'ALREADY_SENT';
  end if;
  insert into nfc_topup_requests(shop, wallet_id, buyer_name, amount, note, job_id)
    values (j.shop, p_wallet, p_name, j.reward, coalesce(j.emoji, '💪') || ' ' || j.title, j.id) returning id into v_id;
  return v_id;
end $$;

create or replace function public.nfc_decide_topup(p_id bigint, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r public.nfc_topup_requests;
begin
  select * into r from nfc_topup_requests where id = p_id for update;
  if not found or r.status <> 'pending' then return; end if;
  update nfc_topup_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now() where id = p_id;
  if p_approve then
    update nfc_wallets set balance = balance + r.amount, updated_at = now() where id = r.wallet_id;
    insert into nfc_txns(shop, wallet_id, amount, kind, note)
      values (r.shop, r.wallet_id, r.amount, 'job', 'ค่าจ้าง: ' || coalesce(r.note, 'ทำงาน'));
  end if;
end $$;

-- ลูกค้าส่งคำขอเองตรงๆ ไม่ได้แล้ว ต้องผ่าน nfc_submit_job
drop policy if exists nfc_topreq_insert on public.nfc_topup_requests;
revoke execute on function public.nfc_submit_job, public.nfc_decide_topup from public, anon;
grant  execute on function public.nfc_submit_job, public.nfc_decide_topup to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'nfc_jobs') then
    alter publication supabase_realtime add table public.nfc_jobs;
  end if;
end $$;
