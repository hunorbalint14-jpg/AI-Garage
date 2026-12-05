-- Unverified passwords (AI Scan alerts #60, #65).
--
-- Self-service accounts are created unconfirmed, with the password the
-- registrant typed. Nothing proved that person owns the address. When the real
-- owner of that inbox later signs in with an emailed magic link (or accepts a
-- staff / platform-admin invite), Supabase confirms the address, and the
-- password chosen by whoever registered it starts working too. An attacker
-- could pre-register a victim's email and wait.
--
-- This flags every password set on an unconfirmed account, whatever created
-- it (our register / signup actions, the admin API, or Supabase's public
-- signup endpoint): app_metadata.password_unverified = true. The app settles
-- the flag at sign-in (src/lib/unverified-password.ts): the confirmation link
-- emailed right after registering keeps the password; any other magic-link,
-- invite or recovery sign-in replaces it with a random one, so only the inbox
-- owner can set a password from then on.
--
-- app_metadata is server-controlled: users can't set or clear it themselves.

create or replace function private.flag_unverified_password()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is null
     and coalesce(new.encrypted_password, '') <> ''
     and (tg_op = 'INSERT' or new.encrypted_password is distinct from old.encrypted_password)
  then
    new.raw_app_meta_data :=
      coalesce(new.raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('password_unverified', true);
  end if;
  return new;
end;
$$;

revoke all on function private.flag_unverified_password() from public;

drop trigger if exists flag_unverified_password on auth.users;
create trigger flag_unverified_password
  before insert or update of encrypted_password on auth.users
  for each row execute function private.flag_unverified_password();

-- Accounts already waiting for confirmation with a password.
update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('password_unverified', true)
 where email_confirmed_at is null
   and coalesce(encrypted_password, '') <> '';
