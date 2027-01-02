-- The owner's answer to "How did you hear about us?" on the sign-up page
-- (src/lib/heard-from.ts). Null: not answered, or signed up before we asked.
alter table public.organizations add column heard_from text;
