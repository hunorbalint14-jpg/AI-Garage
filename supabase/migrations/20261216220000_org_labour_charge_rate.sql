-- Labour charge-out rate: what a customer pays per hour of labour, £ ex-VAT
-- (job item prices are stored net). Prefills new labour lines on quotes and
-- is asked by the setup copilot. Separate from labour_cost_rate, which is what
-- an hour costs the business and only feeds margin reporting. Null = not set.
-- Column on an existing table: organizations' RLS policies already cover it.
alter table public.organizations
  add column if not exists labour_charge_rate numeric(10,2)
    check (labour_charge_rate is null or (labour_charge_rate >= 0 and labour_charge_rate <= 1000));

comment on column public.organizations.labour_charge_rate is 'Labour charge-out rate, £ per hour before VAT. Prefills new labour lines. Null = not set.';
