-- Companies House details for limited companies and LLPs, filled in by the
-- setup copilot's company lookup (owner applies them on a card). Columns on an
-- existing table: organizations' RLS policies already cover them.
alter table public.organizations
  add column if not exists company_number text
    check (company_number is null or company_number ~ '^[A-Z0-9]{8}$'),
  add column if not exists legal_name text
    check (legal_name is null or char_length(legal_name) <= 200),
  add column if not exists registered_office text
    check (registered_office is null or char_length(registered_office) <= 300);

comment on column public.organizations.company_number is 'Companies House company number (8 characters), when the business is a company or LLP.';
comment on column public.organizations.legal_name is 'Registered name at Companies House, which can differ from the trading name in organizations.name.';
comment on column public.organizations.registered_office is 'Registered office address from Companies House, one line.';
