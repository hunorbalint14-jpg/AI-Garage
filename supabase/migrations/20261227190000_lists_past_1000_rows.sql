-- Supabase returns at most 1,000 rows per request, so totals added up in the
-- app went wrong for bigger garages (#753).

-- One entry per customer: what they owe, what they've spent, and their visits.
-- One jsonb value rather than rows, so the row limit doesn't apply to it.
-- Jobs belong to a branch, so only the branches the viewer can open count.
create or replace function public.customer_totals(p_organization_id uuid, p_location_ids uuid[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(customer_id, to_jsonb(t) - 'customer_id'), '{}'::jsonb)
  from (
    select
      customer_id,
      coalesce(sum(owed), 0) as balance,
      coalesce(sum(spent), 0) as spent,
      max(paid_at) as last_paid,
      count(job_id) as visits,
      max(completed_at) as last_job
    from (
      select
        i.customer_id,
        case when i.status = 'sent' then greatest(0, i.total - coalesce(i.amount_paid, 0)) end as owed,
        case when i.status = 'paid' then i.total end as spent,
        case when i.status = 'paid' then i.paid_at end as paid_at,
        null::uuid as job_id,
        null::timestamptz as completed_at
      from public.invoices i
      where i.organization_id = p_organization_id and i.customer_id is not null
      union all
      select j.customer_id, null, null, null, j.id, j.completed_at
      from public.jobs j
      where j.location_id = any(p_location_ids) and j.status = 'complete' and j.customer_id is not null
    ) x
    group by customer_id
  ) t
$$;

-- The account with this email, if there is one. Sign-in stores emails in lower case.
create or replace function public.user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from auth.users where email = lower(trim(p_email)) and not is_sso_user limit 1
$$;

-- Server only: both trust the caller to have checked who is asking.
revoke all on function public.customer_totals(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.customer_totals(uuid, uuid[]) to service_role;
grant execute on function public.user_id_by_email(text) to service_role;
