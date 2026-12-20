-- NFC Shop · อัปเดต 12: ตั้งเวลาเปิด-ปิดร้านอัตโนมัติ (เวลาไทย, รองรับเปิดข้ามเที่ยงคืน) (รันซ้ำได้)
alter table public.nfc_shops add column if not exists sched_on    boolean not null default false;
alter table public.nfc_shops add column if not exists sched_open  time not null default '08:00';
alter table public.nfc_shops add column if not exists sched_close time not null default '17:00';

-- ร้านเปิดอยู่ไหม: ตั้งเวลาไว้ → ดูตามเวลา, ไม่ได้ตั้ง → ต้องกดเปิดร้านและเครื่องคนขายยังออนไลน์
create or replace function public.nfc_shop_is_open(p_shop text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when s.sched_on then
        case when s.sched_open <= s.sched_close
             then (now() at time zone 'Asia/Bangkok')::time >= s.sched_open and (now() at time zone 'Asia/Bangkok')::time < s.sched_close
             else (now() at time zone 'Asia/Bangkok')::time >= s.sched_open or  (now() at time zone 'Asia/Bangkok')::time < s.sched_close
        end
      else s.is_open and s.last_seen > now() - interval '3 minutes'
    end
    from nfc_shops s where s.code = p_shop), false);
$$;

create or replace function public.nfc_place_order(p_shop text, p_buyer text, p_buyer_name text, p_items jsonb, p_total int, p_status text default 'ordered')
returns bigint language plpgsql security definer set search_path = public as $$
declare v_bal int; v_unpaid int; v_id bigint;
begin
  if p_total <= 0 then raise exception 'BAD_TOTAL'; end if;
  if p_buyer is null then raise exception 'NO_WALLET'; end if;
  if not public.nfc_shop_is_open(p_shop) then raise exception 'SHOP_CLOSED'; end if;
  select balance into v_bal from nfc_wallets where id = p_buyer for update;
  if v_bal is null then raise exception 'NO_WALLET'; end if;
  select coalesce(sum(total), 0) into v_unpaid from nfc_orders where buyer_id = p_buyer and status in ('ordered','served','billing');
  if v_bal < v_unpaid + p_total then raise exception 'NOT_ENOUGH'; end if;
  insert into nfc_orders(shop, buyer_id, buyer_name, items, total, status)
    values (p_shop, p_buyer, p_buyer_name, p_items, p_total, 'ordered') returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.nfc_shop_is_open, public.nfc_place_order from public, anon;
grant  execute on function public.nfc_shop_is_open, public.nfc_place_order to authenticated;
