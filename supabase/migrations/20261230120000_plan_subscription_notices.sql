-- Service plan renewal reminders and fee changes. Columns on an existing table:
-- plan_subscriptions' RLS policy (members only, select only) already covers them.
-- last_reminder_at: when the customer was last emailed about a coming renewal.
-- fee_percent: the platform fee Stripe holds for the subscription. Null = not read yet.
alter table public.plan_subscriptions
  add column if not exists last_reminder_at timestamptz,
  add column if not exists fee_percent numeric(5, 2);
