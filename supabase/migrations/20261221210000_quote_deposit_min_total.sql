-- Smallest quote a deposit applies to, £ including VAT: deposits are only taken
-- when the total the customer approves is at least this much. Null = every
-- quote, which is how deposits worked before, so existing garages don't change.
-- Only matters when quote_deposit_pct is above 0.
-- Column on an existing table: organizations' RLS policies already cover it.
alter table public.organizations
  add column if not exists quote_deposit_min_total numeric(10,2)
    check (quote_deposit_min_total is null or (quote_deposit_min_total > 0 and quote_deposit_min_total <= 100000));

comment on column public.organizations.quote_deposit_min_total is 'Smallest approved quote total (£ inc VAT) that takes a deposit. Null = every quote.';
