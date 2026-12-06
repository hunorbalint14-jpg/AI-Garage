-- Passkey step-up, enforced in the database as well as the app
-- (AI Scan alerts 56, 66, 71, 72).
--
-- With owner MFA enforced, the staff portal refused an owner / admin /
-- accountant who hadn't passed a passkey step-up, but the read policies only
-- checked membership. Anyone holding the password could sign in for a JWT and
-- read the organisation's data straight from the Data API, never meeting the
-- step-up. The marker the app checked was a cookie the database never saw.
--
-- 1. Enforcement moves from the OWNER_MFA_ENFORCED env var to the
--    owner_mfa_enforced feature flag, so the app and RLS read the same switch.
--    It ships OFF: nothing changes until an operator flips it.
-- 2. public.mfa_verified_sessions records each Supabase session (the JWT's
--    session_id claim) that passed a step-up. The step-up route writes it with
--    the service role; the app's cookie is bound to the same session id.
-- 3. private.mfa_satisfied(org_id) is true when enforcement is off, when the
--    caller holds no org-level role (owner / admin / accountant) in that
--    organisation, or when this session has a step-up from the last 12 hours.
--    The org-level roles match mfaAppliesToRole() in src/lib/mfa.ts.
-- 4. Every org / branch helper now requires it for the membership half. The
--    platform-admin half is unchanged: the admin portal has no step-up yet.
-- 5. The two policies that check org_users directly (audit_log, role_templates)
--    get the same gate.
-- 6. public.passkey_enrolment_codes holds the emailed one-time code that a
--    user with no passkey must enter, while enforcement is on, before
--    registering their first one (alert 72). Service role only.
--
-- Deploy before the code. Old code keeps working: the flag is off, so every
-- helper behaves as before.

insert into public.feature_flags (key, enabled)
values ('owner_mfa_enforced', false)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Sessions that passed a passkey step-up.
-- ---------------------------------------------------------------------------
create table if not exists public.mfa_verified_sessions (
  -- auth.sessions.id, from the access token's session_id claim. No foreign key
  -- into the auth schema: GoTrue owns it. A row for an ended session is inert
  -- (no JWT carries that id any more) and is pruned after 12 hours.
  session_id  uuid primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  verified_at timestamptz not null default now()
);

create index if not exists mfa_verified_sessions_user_id_idx
  on public.mfa_verified_sessions (user_id);
create index if not exists mfa_verified_sessions_verified_at_idx
  on public.mfa_verified_sessions (verified_at);

alter table public.mfa_verified_sessions enable row level security;

create policy "mfa_verified_sessions_service_only" on public.mfa_verified_sessions
  for all using (false) with check (false);

grant all on public.mfa_verified_sessions to service_role;

-- ---------------------------------------------------------------------------
-- Emailed code for a first passkey while enforcement is on.
-- ---------------------------------------------------------------------------
create table if not exists public.passkey_enrolment_codes (
  -- One live code per user: sending a new one replaces it.
  user_id     uuid primary key references auth.users (id) on delete cascade,
  -- The session that asked for it. Only that session can redeem the code or
  -- use the proof it turns into.
  session_id  uuid not null,
  code_hash   text not null,
  expires_at  timestamptz not null,
  attempts    integer not null default 0,
  -- Set once the right code is entered; the proof is spent when the passkey
  -- is saved.
  verified_at timestamptz,
  created_at  timestamptz not null default now()
);

alter table public.passkey_enrolment_codes enable row level security;

create policy "passkey_enrolment_codes_service_only" on public.passkey_enrolment_codes
  for all using (false) with check (false);

grant all on public.passkey_enrolment_codes to service_role;

-- ---------------------------------------------------------------------------
-- The gate.
-- ---------------------------------------------------------------------------
create or replace function private.mfa_satisfied(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $body$
  select
    not coalesce(
      (select f.enabled from public.feature_flags f where f.key = 'owner_mfa_enforced'),
      false
    )
    or not exists (
      select 1 from public.org_users ou
      where ou.user_id = (select auth.uid())
        and ou.organization_id = org_id
        and ou.role in ('owner', 'admin', 'accountant')
    )
    or exists (
      select 1 from public.mfa_verified_sessions m
      where m.session_id = nullif((select auth.jwt()) ->> 'session_id', '')::uuid
        and m.user_id = (select auth.uid())
        and m.verified_at > now() - interval '12 hours'
    );
$body$;

revoke all on function private.mfa_satisfied(uuid) from public, anon;
grant execute on function private.mfa_satisfied(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers. Same bodies as before, with the membership half gated.
-- create or replace keeps each function's OID and grants, so every policy
-- bound to them picks this up unchanged.
-- ---------------------------------------------------------------------------
create or replace function private.is_org_member(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $body$
  select private.is_platform_admin() or (
    private.mfa_satisfied(org_id)
    and exists (
      select 1 from public.org_users
      where user_id = auth.uid() and organization_id = org_id
    )
  );
$body$;

create or replace function private.is_org_owner(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $body$
  select private.is_platform_admin() or (
    private.mfa_satisfied(org_id)
    and exists (
      select 1 from public.org_users
      where user_id = auth.uid() and organization_id = org_id and role = 'owner'
    )
  );
$body$;

create or replace function private.is_org_admin(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $body$
  select private.is_platform_admin() or (
    private.mfa_satisfied(org_id)
    and exists (
      select 1 from public.org_users
      where user_id = auth.uid() and organization_id = org_id and role in ('owner', 'admin')
    )
  );
$body$;

create or replace function private.is_org_finance(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $body$
  select private.is_platform_admin() or (
    private.mfa_satisfied(org_id)
    and exists (
      select 1 from public.org_users
      where user_id = auth.uid() and organization_id = org_id
        and role in ('owner', 'admin', 'accountant')
    )
  );
$body$;

create or replace function private.is_org_staff(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $body$
  select private.is_platform_admin() or (
    private.mfa_satisfied(org_id)
    and (
      exists (
        select 1 from public.org_users
        where user_id = auth.uid() and organization_id = org_id
      )
      or exists (
        select 1
        from public.location_users lu
        join public.locations l on l.id = lu.location_id
        where lu.user_id = auth.uid() and l.organization_id = org_id
      )
    )
  );
$body$;

create or replace function private.is_location_member(loc_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $body$
  select
    private.is_platform_admin()
    or (
      private.mfa_satisfied((select l.organization_id from public.locations l where l.id = loc_id))
      and (
        exists (
          select 1 from public.location_users
          where user_id = auth.uid() and location_id = loc_id
        )
        or exists (
          select 1
          from public.locations l
          join public.org_users ou on ou.organization_id = l.organization_id
          where l.id = loc_id and ou.user_id = auth.uid() and ou.role in ('owner', 'admin')
        )
      )
    );
$body$;

create or replace function private.has_location_permission(loc_id uuid, perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $body$
  select
    private.is_platform_admin()
    or (
      private.mfa_satisfied((select l.organization_id from public.locations l where l.id = loc_id))
      and (
        exists (
          select 1
          from public.locations l
          join public.org_users ou on ou.organization_id = l.organization_id
          where l.id = loc_id
            and ou.user_id = (select auth.uid())
            and ou.role in ('owner', 'admin')
        )
        or (
          perm not in ('staff_manage', 'org_settings', 'gdpr_actions')
          and exists (
            select 1
            from public.location_users lu
            where lu.location_id = loc_id
              and lu.user_id = (select auth.uid())
              and lu.permissions -> perm = 'true'::jsonb
          )
          and not exists (
            select 1
            from public.locations l
            join public.org_users ou on ou.organization_id = l.organization_id
            where l.id = loc_id
              and ou.user_id = (select auth.uid())
          )
        )
      )
    );
$body$;

-- ---------------------------------------------------------------------------
-- Policies that check org_users themselves.
-- ---------------------------------------------------------------------------
drop policy if exists "audit_log_owner_read" on public.audit_log;
create policy "audit_log_owner_read" on public.audit_log
  for select to authenticated
  using (
    organization_id is not null
    and private.mfa_satisfied(organization_id)
    and exists (
      select 1 from public.org_users
      where org_users.user_id = (select auth.uid())
        and org_users.organization_id = audit_log.organization_id
        and org_users.role in ('owner', 'admin')
    )
  );

drop policy if exists "role_templates_select" on public.role_templates;
create policy "role_templates_select" on public.role_templates
  for select to authenticated
  using (
    organization_id is null
    or (
      private.mfa_satisfied(organization_id)
      and (
        exists (
          select 1 from public.org_users ou
          where ou.organization_id = role_templates.organization_id
            and ou.user_id = (select auth.uid())
        )
        or exists (
          select 1
          from public.location_users lu
          join public.locations l on l.id = lu.location_id
          where lu.user_id = (select auth.uid())
            and l.organization_id = role_templates.organization_id
        )
      )
    )
  );
