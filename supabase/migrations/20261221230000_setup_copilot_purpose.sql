-- What a copilot session is for, now that the copilot also helps after setup:
--   setup   — the first-login setup chat (every row so far)
--   branch  — the guided chat for a branch added later (location_id = that branch)
--   support — settings changes the support assistant suggested in one answer;
--             holds only the cards, so it is created already completed
--
-- location_id is the branch the cards change, whatever branch the owner has
-- switched to by the time they press Apply.

alter table public.setup_copilot_sessions
  add column if not exists purpose text not null default 'setup';

alter table public.setup_copilot_sessions
  drop constraint if exists setup_copilot_sessions_purpose_check;
alter table public.setup_copilot_sessions
  add constraint setup_copilot_sessions_purpose_check
  check (purpose in ('setup', 'branch', 'support'));
