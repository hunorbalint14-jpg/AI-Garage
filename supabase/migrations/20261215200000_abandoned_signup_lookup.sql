-- Garage sign-ups whose welcome email hard-bounced.
--
-- signUpGarage creates the owner UNCONFIRMED plus an org, branch and
-- membership, then emails the confirm link. When that email hard-bounces the
-- owner can never confirm or sign in, and the org keeps its subdomain forever.
-- The Resend webhook calls this to find such a sign-up so it can delete it.
--
-- Returns a row only when every one of these holds, so a real garage is never
-- matched:
--   - the auth user with that email has never confirmed it and never signed in;
--   - they belong to exactly one org, as its owner;
--   - that org has no other member;
--   - the org was created in the last 7 days.
--
-- auth.users isn't reachable through the Data API, hence a SECURITY DEFINER
-- function, callable by service_role only.

create or replace function public.abandoned_signup_for_email(p_email text)
returns table (user_id uuid, organization_id uuid, slug text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, o.id, o.slug
  from auth.users u
  join public.org_users ou on ou.user_id = u.id and ou.role = 'owner'
  join public.organizations o on o.id = ou.organization_id
  where lower(u.email) = lower(trim(p_email))
    and u.email_confirmed_at is null
    and u.last_sign_in_at is null
    and o.created_at > now() - interval '7 days'
    and (select count(*) from public.org_users m where m.user_id = u.id) = 1
    and (select count(*) from public.org_users m where m.organization_id = o.id) = 1;
$$;

revoke all on function public.abandoned_signup_for_email(text) from public, anon, authenticated;
grant execute on function public.abandoned_signup_for_email(text) to service_role;
