-- AI Scan alert #69 (login CSRF on /auth/handoff).
--
-- /auth/handoff no longer redeems an emailed (or otherwise unbound) sign-in
-- link on a plain GET. It first shows "Continue as <email>", so someone sent
-- a link for another person's account can see that before signing in to it.
-- This function tells the server which address an unused link token belongs
-- to, without redeeming it. GoTrue keeps the hash of every outstanding email
-- link token in auth.one_time_tokens (relates_to = the address it was sent to).
--
-- Only the service role may call it: the token hash is the secret part of the
-- link, so knowing it already means holding the link.

create or replace function public.email_link_account(p_token_hash text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email
  from auth.one_time_tokens t
  join auth.users u on u.id = t.user_id
  where t.token_hash = p_token_hash
    -- magic links for confirmed accounts use the recovery token; for
    -- unconfirmed ones, the confirmation token.
    and t.token_type in ('confirmation_token', 'recovery_token')
  limit 1
$$;

revoke all on function public.email_link_account(text) from public, anon, authenticated;
grant execute on function public.email_link_account(text) to service_role;
