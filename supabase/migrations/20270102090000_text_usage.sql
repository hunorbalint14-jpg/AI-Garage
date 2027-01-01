-- Monthly text allowance per garage (src/lib/text-allowance.ts).
-- One row per organisation and month (UK time). Campaigns send many texts at
-- once, so a text is counted and checked in one statement: two can't both take
-- the last one.

create table public.text_usage (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  month           date not null,
  used            integer not null default 0 check (used >= 0),
  limit_told_at   timestamptz, -- when the garage was told its texts had run out
  primary key (organization_id, month)
);

alter table public.text_usage enable row level security;

create policy "Org admins can read text usage" on public.text_usage
  for select to authenticated
  using (private.is_org_admin(organization_id));

-- Counts p_count towards this month. A negative count gives texts back.
--   'ok'            counted
--   'first_refusal' over the limit, and the garage hasn't been told this month
--   'refused'       over the limit
create or replace function public.use_texts(p_organization_id uuid, p_count integer, p_limit integer)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', now() at time zone 'Europe/London')::date;
begin
  insert into public.text_usage (organization_id, month)
  values (p_organization_id, v_month)
  on conflict do nothing;

  update public.text_usage
  set used = greatest(0, used + p_count)
  where organization_id = p_organization_id
    and month = v_month
    and (p_count <= 0 or used + p_count <= p_limit);
  if found then
    return 'ok';
  end if;

  update public.text_usage
  set limit_told_at = now()
  where organization_id = p_organization_id
    and month = v_month
    and limit_told_at is null;
  return case when found then 'first_refusal' else 'refused' end;
end;
$$;

-- Service-role only: it takes any organisation id.
revoke all on function public.use_texts(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.use_texts(uuid, integer, integer) to service_role;
