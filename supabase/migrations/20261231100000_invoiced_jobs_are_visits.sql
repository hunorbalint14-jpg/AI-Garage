-- Invoicing a job changes its status, so it stopped counting as a visit: "Visits"
-- went down and "Last in" went back to "never" until the invoice was paid.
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
        null::numeric as spent,
        null::timestamptz as paid_at,
        null::uuid as job_id,
        null::timestamptz as completed_at
      from public.invoices i
      where i.organization_id = p_organization_id and i.customer_id is not null
      union all
      select t.customer_id, null, t.total, case when t.total > 0 then t.taken_at end, null, null
      from public.takings t
      where t.organization_id = p_organization_id and t.customer_id is not null
      union all
      select j.customer_id, null, null, null, j.id, j.completed_at
      from public.jobs j
      where j.location_id = any(p_location_ids) and j.status in ('complete', 'invoiced') and j.customer_id is not null
    ) x
    group by customer_id
  ) t
$$;
