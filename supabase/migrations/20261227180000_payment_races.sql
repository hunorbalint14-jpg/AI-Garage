-- Two things done at the same moment must not both go through.

-- One invoice per job (#748). Two staff clicking "Create invoice" together both
-- passed the check in the app and billed the customer twice. Consolidated
-- invoices keep job_id null; their jobs are unique in invoice_jobs.
create unique index if not exists invoices_job_id_key
  on public.invoices (job_id) where job_id is not null;

-- Spread one customer payment over their unpaid invoices, oldest first (#751).
-- The invoices are locked before what is owed is read, so a bank payment and a
-- card payment at the same moment can't both be put on the same money.
create or replace function public.apply_account_payment(
  p_organization_id uuid,
  p_customer_id     uuid,
  p_location_id     uuid,
  p_amount          numeric,
  p_method          text,
  p_reference       text default null,
  p_received_at     date default null,
  p_recorded_by     uuid default null,
  -- Set: only this invoice, drafts included. Null: every sent one.
  p_invoice_id      uuid default null
)
returns table (payment_id uuid, unallocated numeric, allocation_ids uuid[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment uuid;
  v_left    numeric := round(p_amount, 2);
  v_ids     uuid[] := '{}';
  v_id      uuid;
  v_take    numeric;
  inv       record;
begin
  insert into public.payments
    (organization_id, customer_id, location_id, amount, method, reference, received_at, recorded_by)
  values
    (p_organization_id, p_customer_id, p_location_id, v_left, p_method, p_reference,
     coalesce(p_received_at, current_date), p_recorded_by)
  returning id into v_payment;

  for inv in
    select i.id, i.total - coalesce(i.amount_paid, 0) as due
      from public.invoices i
     where i.customer_id = p_customer_id
       -- Only this organisation's invoices, whoever passed the customer id.
       and i.organization_id = p_organization_id
       and case when p_invoice_id is null then i.status = 'sent'
                else i.id = p_invoice_id and i.status in ('draft', 'sent') end
     order by i.issued_at, i.invoice_number
       for update
  loop
    exit when v_left <= 0;
    continue when inv.due <= 0;
    v_take := least(v_left, inv.due);

    insert into public.payment_allocations (payment_id, invoice_id, amount)
    values (v_payment, inv.id, v_take)
    returning id into v_id;
    v_ids := v_ids || v_id;

    update public.invoices i
       set amount_paid = coalesce(i.amount_paid, 0) + v_take,
           status  = case when v_take >= inv.due then 'paid' else i.status end,
           paid_at = case when v_take >= inv.due then now() else i.paid_at end
     where i.id = inv.id;
    v_left := v_left - v_take;
  end loop;

  return query select v_payment, v_left, v_ids;
end;
$$;

-- Server only: it writes money, and trusts its caller's checks.
revoke execute on function public.apply_account_payment(uuid, uuid, uuid, numeric, text, text, date, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.apply_account_payment(uuid, uuid, uuid, numeric, text, text, date, uuid, uuid)
  to service_role;
