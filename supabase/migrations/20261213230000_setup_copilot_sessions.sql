-- Setup copilot (first-run chat on /staff/onboarding).
--
-- One row per copilot conversation. `messages` is the Claude conversation
-- (content blocks replayed verbatim on the next turn, so it is append-only),
-- `transcript` is the plain owner/assistant text the chat renders, and
-- `proposals` holds every settings change the copilot suggested: its kind,
-- risk tier, payload, status (pending / applied / dismissed / undone) and the
-- prior value an undo restores.
--
-- Service-role only, like the other server-owned tables since
-- 20261205120000_rls_api_roles_read_only: the page and route read it after
-- their own owner check, and every write goes through server code.

create table if not exists public.setup_copilot_sessions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  location_id     uuid not null references public.locations (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  messages        jsonb not null default '[]'::jsonb,
  transcript      jsonb not null default '[]'::jsonb,
  proposals       jsonb not null default '[]'::jsonb,
  -- Owner actions (apply / undo / dismiss) since the model last spoke; the
  -- route hands them to the model at the start of the next turn.
  pending_notes   jsonb not null default '[]'::jsonb,
  completed_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists setup_copilot_sessions_org_idx
  on public.setup_copilot_sessions (organization_id, created_at desc);

alter table public.setup_copilot_sessions enable row level security;

create policy "setup_copilot_sessions_service_only" on public.setup_copilot_sessions
  for all using (false) with check (false);

grant all on public.setup_copilot_sessions to service_role;
