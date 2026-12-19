-- NFC Shop · อัปเดต 7: ลูกค้าเติมเงินเองไม่ได้ → ส่ง "คำขอเติมเงิน" ให้คนขายอนุมัติ, ลูกค้าใหม่ได้ 500 (รันซ้ำได้)

create table if not exists public.nfc_topup_requests (
  id         bigint generated always as identity primary key,
  shop       text not null,
  wallet_id  text not null,
  buyer_name text not null,
  amount     int  not null check (amount > 0 and amount <= 5000),
  note       text,
  status     text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists nfc_topup_req_shop_idx on public.nfc_topup_requests (shop, id desc);
alter table public.nfc_topup_requests enable row level security;
drop policy if exists nfc_topreq_read   on public.nfc_topup_requests;
drop policy if exists nfc_topreq_insert on public.nfc_topup_requests;
create policy nfc_topreq_read   on public.nfc_topup_requests for select to authenticated using (true);
create policy nfc_topreq_insert on public.nfc_topup_requests for insert to authenticated with check (status = 'pending');

-- คนขายอนุมัติ/ไม่อนุมัติ
create or replace function public.nfc_decide_topup(p_id bigint, p_approve boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r public.nfc_topup_requests;
begin
  select * into r from nfc_topup_requests where id = p_id for update;
  if not found or r.status <> 'pending' then return; end if;
  update nfc_topup_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now() where id = p_id;
  if p_approve then
    update nfc_wallets set balance = balance + r.amount, updated_at = now() where id = r.wallet_id;
    insert into nfc_txns(shop, wallet_id, amount, kind, note) values (r.shop, r.wallet_id, r.amount, 'topup', 'เติมเงิน (คนขายอนุมัติ)');
  end if;
end $$;

-- ลูกค้าใหม่ได้ 500 เสมอ
create or replace function public.nfc_ensure_wallet(p_id text, p_shop text, p_name text, p_role text)
returns public.nfc_wallets language plpgsql security definer set search_path = public as $$
declare w public.nfc_wallets; v_start int := case when p_role = 'buyer' then 500 else 0 end;
begin
  select * into w from nfc_wallets where id = p_id;
  if found then
    update nfc_wallets set name = p_name,
      last_shop = case when p_role = 'buyer' and p_shop is not null then p_shop else last_shop end
      where id = p_id returning * into w;
    return w;
  end if;
  insert into nfc_wallets(id, shop, name, role, balance, last_shop)
    values (p_id, case when p_role = 'buyer' then null else p_shop end, p_name, p_role, v_start,
            case when p_role = 'buyer' then p_shop end)
    returning * into w;
  if v_start > 0 then
    insert into nfc_txns(shop, wallet_id, amount, kind, note) values (coalesce(p_shop, 'global'), p_id, v_start, 'topup', 'เงินตั้งต้นลูกค้าใหม่');
  end if;
  return w;
end $$;

-- ปิดทางเติมเงินตรง (ต้องผ่านคำขอ + อนุมัติเท่านั้น)
revoke execute on function public.nfc_topup from public, anon, authenticated;
revoke execute on function public.nfc_decide_topup, public.nfc_ensure_wallet from public, anon;
grant  execute on function public.nfc_decide_topup, public.nfc_ensure_wallet to authenticated;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'nfc_topup_requests') then
    alter publication supabase_realtime add table public.nfc_topup_requests;
  end if;
end $$;
