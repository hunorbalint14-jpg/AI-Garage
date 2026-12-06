-- AI Scan alert #64: invoice and quote read policies ignored staff permissions.
--
-- The SELECT policies on invoices (and the other money tables) and on quotes
-- let any member of the branch read every row. The app hides those pages from
-- staff without the matching permission (canViewInvoices / canViewQuotes in
-- src/lib/staff-access.ts), but a signed-in mechanic could still read them by
-- calling the Supabase Data API with their own session.
--
-- The app reads all of these tables with the service-role client, so these
-- policies only govern direct Data API access. They now mirror the app's
-- gates:
--   invoices, credit_notes, invoice_jobs, payments, payment_allocations,
--   finance_applications  -> the "invoices" permission, or org finance
--                            (owner | admin | accountant), as before;
--   quotes, quote_items, quote_revisions -> the "quotes_approve_view"
--                            permission (customer responses, decline reasons,
--                            deposit status).
-- work_authorisations stays readable by every branch member: the app shows
-- them on the job page and /staff/authorisations to anyone on the branch.

-- Mirrors hasPermission() in src/lib/permissions.ts for one branch:
--   - platform admins and org owners/admins hold every permission;
--   - anyone else with an org-level role (the accountant) gets nothing from
--     branch permissions; their finance access is is_org_finance();
--   - branch staff hold a permission when location_users.permissions has it
--     set to JSON true. The hard-locked owner/admin permissions never come
--     from a branch row.
create or replace function private.has_location_permission(loc_id uuid, perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    private.is_platform_admin()
    or exists (
      select 1
      from public.locations l
      join public.org_users ou on ou.organization_id = l.organization_id
      where l.id = loc_id
        and ou.user_id = (select auth.uid())
        and ou.role in ('owner', 'admin')
    )
    or (
      perm not in ('staff_manage', 'org_settings', 'gdpr_actions')
      and exists (
        select 1
        from public.location_users lu
        where lu.location_id = loc_id
          and lu.user_id = (select auth.uid())
          and lu.permissions -> perm = 'true'::jsonb
      )
      and not exists (
        select 1
        from public.locations l
        join public.org_users ou on ou.organization_id = l.organization_id
        where l.id = loc_id
          and ou.user_id = (select auth.uid())
      )
    );
$$;

revoke all on function private.has_location_permission(uuid, text) from public, anon;
grant execute on function private.has_location_permission(uuid, text) to authenticated;

-- ── Money tables: the "invoices" permission or org finance ─────────────────
drop policy if exists "invoices_member_read" on public.invoices;
create policy "invoices_member_read" on public.invoices for select to authenticated
  using (
    private.has_location_permission(location_id, 'invoices')
    or private.is_org_finance(organization_id)
  );

drop policy if exists "credit_notes_member_read" on public.credit_notes;
create policy "credit_notes_member_read" on public.credit_notes for select to authenticated
  using (
    private.has_location_permission(location_id, 'invoices')
    or private.is_org_finance(organization_id)
  );

drop policy if exists "invoice_jobs_finance" on public.invoice_jobs;
create policy "invoice_jobs_finance" on public.invoice_jobs for select to authenticated
  using (
    exists (
      select 1 from public.invoices i
      where i.id = invoice_jobs.invoice_id
        and (
          private.has_location_permission(i.location_id, 'invoices')
          or private.is_org_finance(i.organization_id)
        )
    )
  );

drop policy if exists "payments_finance" on public.payments;
create policy "payments_finance" on public.payments for select to authenticated
  using (
    private.has_location_permission(location_id, 'invoices')
    or private.is_org_finance(organization_id)
  );

drop policy if exists "payment_allocations_finance" on public.payment_allocations;
create policy "payment_allocations_finance" on public.payment_allocations for select to authenticated
  using (
    exists (
      select 1 from public.payments p
      where p.id = payment_allocations.payment_id
        and (
          private.has_location_permission(p.location_id, 'invoices')
          or private.is_org_finance(p.organization_id)
        )
    )
  );

-- finance_applications_finance_read (is_org_finance) is unchanged.
drop policy if exists "finance_applications_member_read" on public.finance_applications;
create policy "finance_applications_member_read" on public.finance_applications for select to authenticated
  using (private.has_location_permission(location_id, 'invoices'));

-- ── Quotes: the "quotes_approve_view" permission ───────────────────────────
drop policy if exists "quotes_select" on public.quotes;
create policy "quotes_select" on public.quotes for select to authenticated
  using (private.has_location_permission(location_id, 'quotes_approve_view'));

drop policy if exists "quote_items_select" on public.quote_items;
create policy "quote_items_select" on public.quote_items for select to authenticated
  using (
    exists (
      select 1 from public.quotes q
      where q.id = quote_items.quote_id
        and private.has_location_permission(q.location_id, 'quotes_approve_view')
    )
  );

drop policy if exists "quote_revisions_select" on public.quote_revisions;
create policy "quote_revisions_select" on public.quote_revisions for select to authenticated
  using (
    exists (
      select 1 from public.quotes q
      where q.id = quote_revisions.quote_id
        and private.has_location_permission(q.location_id, 'quotes_approve_view')
    )
  );
