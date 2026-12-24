-- Prepaid AI top-ups (src/lib/ai-topups.ts). A ledger: bought amounts are
-- positive; use beyond the plan's monthly allowance, and refunds, are negative.
-- What's left never expires.

create table if not exists public.ai_topups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- 'ai' amounts are pence of AI cost; 'receptionist' amounts are conversations.
  kind text not null check (kind in ('ai', 'receptionist')),
  amount numeric(12, 4) not null check (amount <> 0),
  price_pence integer,
  -- Payment intent id for a purchase, 'refund:' + that id for its refund, null
  -- for use. Unique, so a repeated Stripe notice can't add credit twice.
  stripe_ref text unique,
  created_at timestamptz not null default now()
);

create index if not exists ai_topups_organization_idx on public.ai_topups (organization_id, created_at);

alter table public.ai_topups enable row level security;

drop policy if exists ai_topups_finance_read on public.ai_topups;
create policy ai_topups_finance_read on public.ai_topups
  for select to authenticated
  using (private.is_org_finance(organization_id));

create or replace function public.ai_topup_balances(p_organization_id uuid)
returns table (kind text, balance numeric, used_this_month numeric)
language sql
stable
set search_path = ''
as $$
  select t.kind,
    sum(t.amount),
    coalesce(-sum(t.amount) filter (
      where t.stripe_ref is null
        and t.created_at >= date_trunc('month', now() at time zone 'Europe/London') at time zone 'Europe/London'
    ), 0)
  from public.ai_topups t
  where t.organization_id = p_organization_id
  group by t.kind
$$;

-- Service-role only: it takes any organisation id.
revoke all on function public.ai_topup_balances(uuid) from public, anon, authenticated;
grant execute on function public.ai_topup_balances(uuid) to service_role;
