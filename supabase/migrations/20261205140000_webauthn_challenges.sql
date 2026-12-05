-- Server-side, single-use WebAuthn challenges (AI Scan alert #30).
--
-- The expected challenge used to live only in an unsigned httpOnly cookie,
-- with no server-side expiry or consumption: anyone holding a captured
-- assertion could put its challenge back in the cookie and replay it to
-- login/complete (mint another session) or stepup/complete (pass MFA). The
-- 5-minute cookie maxAge was enforced only by the browser.
--
-- Now each begin route stores the challenge here and the cookie carries only
-- the row id. The complete route deletes the row as it reads it (DELETE ...
-- RETURNING), so a challenge verifies at most once, must match the flow it was
-- issued for (purpose) and the user it was issued to (register / stepup), and
-- is refused after expires_at whatever the browser does.
--
-- Auth infrastructure, not tenant data: only the service-role admin client
-- reads or writes it. RLS on with the explicit deny-all marker policy
-- (rls_no_policy_lint convention).

create table if not exists public.webauthn_challenges (
  id          uuid primary key default gen_random_uuid(),
  challenge   text not null,
  purpose     text not null check (purpose in ('register', 'login', 'stepup')),
  -- Set for register / stepup (an already signed-in user); null for login.
  user_id     uuid references auth.users (id) on delete cascade,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

-- Lets the begin routes prune expired rows cheaply.
create index if not exists webauthn_challenges_expires_at_idx
  on public.webauthn_challenges (expires_at);

alter table public.webauthn_challenges enable row level security;

create policy "webauthn_challenges_service_only" on public.webauthn_challenges
  for all using (false) with check (false);

grant all on public.webauthn_challenges to service_role;
