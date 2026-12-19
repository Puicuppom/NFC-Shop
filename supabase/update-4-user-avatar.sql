-- NFC Shop · อัปเดต 4: รูปผู้ใช้ (รันซ้ำได้)
alter table public.nfc_wallets add column if not exists avatar       text;  -- รูปคนซื้อ (data URL)
alter table public.nfc_shops   add column if not exists owner_avatar text;  -- รูปคนขาย

create or replace function public.nfc_set_avatar(p_id text, p_avatar text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_avatar is not null and length(p_avatar) > 200000 then raise exception 'IMAGE_TOO_LARGE'; end if;
  update nfc_wallets set avatar = p_avatar, updated_at = now() where id = p_id;
end $$;
grant execute on function public.nfc_set_avatar to anon, authenticated;
