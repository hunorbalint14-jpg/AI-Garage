-- Monthly AI allowance per garage (src/lib/ai-allowance.ts).
--
-- What an organisation has used since the 1st of the month, UK time. Usage is
-- joined through locations because ai_usage_events.organization_id is optional.

create or replace function public.ai_spend_this_month(p_organization_id uuid)
returns table (feature text, pence numeric)
language sql
stable
set search_path = ''
as $$
  select e.feature, sum(e.cost_pence)
  from public.ai_usage_events e
  join public.locations l on l.id = e.location_id
  where l.organization_id = p_organization_id
    and e.created_at >= date_trunc('month', now() at time zone 'Europe/London') at time zone 'Europe/London'
  group by e.feature
$$;

create or replace function public.receptionist_conversations_this_month(p_organization_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
  from public.receptionist_conversations c
  join public.locations l on l.id = c.location_id
  where l.organization_id = p_organization_id
    and c.started_at >= date_trunc('month', now() at time zone 'Europe/London') at time zone 'Europe/London'
$$;

-- Service-role only: both take any organisation id.
revoke all on function public.ai_spend_this_month(uuid) from public, anon, authenticated;
grant execute on function public.ai_spend_this_month(uuid) to service_role;
revoke all on function public.receptionist_conversations_this_month(uuid) from public, anon, authenticated;
grant execute on function public.receptionist_conversations_this_month(uuid) to service_role;
