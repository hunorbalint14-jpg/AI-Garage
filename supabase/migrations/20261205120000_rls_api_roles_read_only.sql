-- API roles get READ-ONLY row-level security (AI Scan alerts #27, #32, #44).
--
-- The browser holds the anon key plus the user's JWT, so anything the
-- `authenticated` role may write through RLS, a signed-in user can write by
-- calling the Supabase Data API directly, skipping every check in our server
-- actions (app permissions, validation, audit logging). The write policies
-- below only checked membership, so for example:
--   * #32  an owner could UPDATE any column of their organisation, including
--          tenant_plan / tenant_subscription_status (a free paid plan, no
--          platform fee) and primary_color (stored XSS in print pages, #33);
--   * #27  any staff member, including the read-only accountant role, could
--          edit or delete customers and vehicles org-wide;
--   * #44  any branch member could edit quotes, forging customer approval or
--          deposit status, and likewise work authorisations, inspections,
--          deferred work, staff memberships, role templates...
--
-- The app performs NO writes through the RLS-bound client on these tables
-- (every insert/update/delete uses the service-role client inside a server
-- action that has done its own authorisation; the one exception, addCustomer,
-- moves to the service role in the same change). So the API roles keep their
-- SELECT policies and lose every write policy. New tables follow the same rule:
-- SELECT policies for the API roles, writes through server actions only.
--
-- Read access is unchanged: each "for all" policy is replaced by a SELECT
-- policy with the identical USING predicate.

-- ── 1. Pure write policies: drop (each table already has a SELECT policy) ──

drop policy if exists "organizations_update_owner" on public.organizations;

drop policy if exists "customers_insert" on public.customers;
drop policy if exists "customers_update" on public.customers;
drop policy if exists "customers_delete" on public.customers;

drop policy if exists "vehicles_insert" on public.vehicles;
drop policy if exists "vehicles_update" on public.vehicles;
drop policy if exists "vehicles_delete" on public.vehicles;

drop policy if exists "locations_insert_org_owner" on public.locations;
drop policy if exists "locations_update_org_owner" on public.locations;

drop policy if exists "location_special_hours_insert" on public.location_special_hours;
drop policy if exists "location_special_hours_update" on public.location_special_hours;
drop policy if exists "location_special_hours_delete" on public.location_special_hours;

drop policy if exists "org_users_insert" on public.org_users;
drop policy if exists "org_users_update" on public.org_users;
drop policy if exists "org_users_delete" on public.org_users;

drop policy if exists "location_users_insert" on public.location_users;
drop policy if exists "location_users_update" on public.location_users;
drop policy if exists "location_users_delete" on public.location_users;

drop policy if exists "role_templates_insert" on public.role_templates;
drop policy if exists "role_templates_update" on public.role_templates;
drop policy if exists "role_templates_delete" on public.role_templates;

drop policy if exists "inspection_templates_write" on public.inspection_templates;
drop policy if exists "inspection_template_items_write" on public.inspection_template_items;

drop policy if exists "work_authorisations_insert" on public.work_authorisations;

drop policy if exists "staff_notification_prefs_insert_own" on public.staff_notification_prefs;
drop policy if exists "staff_notification_prefs_update_own" on public.staff_notification_prefs;
drop policy if exists "staff_notifications_member_update" on public.staff_notifications;

-- ── 2. "for all" policies: replace with SELECT, same predicate ─────────────

drop policy if exists "quotes_location_members" on public.quotes;
create policy "quotes_select" on public.quotes
  for select to authenticated
  using (private.is_location_member(location_id));

drop policy if exists "quote_items_location_members" on public.quote_items;
create policy "quote_items_select" on public.quote_items
  for select to authenticated
  using (exists (
    select 1 from public.quotes q
    where q.id = quote_items.quote_id and private.is_location_member(q.location_id)
  ));

drop policy if exists "quote_revisions_location_members" on public.quote_revisions;
create policy "quote_revisions_select" on public.quote_revisions
  for select to authenticated
  using (exists (
    select 1 from public.quotes q
    where q.id = quote_revisions.quote_id and private.is_location_member(q.location_id)
  ));

drop policy if exists "inspections_all" on public.inspections;
create policy "inspections_select" on public.inspections
  for select to authenticated
  using (private.is_location_member(location_id));

drop policy if exists "inspection_items_all" on public.inspection_items;
create policy "inspection_items_select" on public.inspection_items
  for select to authenticated
  using (exists (
    select 1 from public.inspections i
    where i.id = inspection_items.inspection_id and private.is_location_member(i.location_id)
  ));

drop policy if exists "inspection_media_all" on public.inspection_media;
create policy "inspection_media_select" on public.inspection_media
  for select to authenticated
  using (exists (
    select 1 from public.inspection_items it
    join public.inspections i on i.id = it.inspection_id
    where it.id = inspection_media.inspection_item_id and private.is_location_member(i.location_id)
  ));

drop policy if exists "deferred_work_all" on public.deferred_work;
create policy "deferred_work_select" on public.deferred_work
  for select to authenticated
  using (private.is_location_member(location_id));

-- wheel_service_events already has an org-wide read policy
-- (wheel_service_events_org_read); keep the branch-member read alongside it.
drop policy if exists "wheel_service_events_member_all" on public.wheel_service_events;
create policy "wheel_service_events_member_read" on public.wheel_service_events
  for select to authenticated
  using (private.is_location_member(location_id));

-- ── 3. primary_color: only #rrggbb from now on (#33) ───────────────────────
-- NOT VALID: enforced for every new write without failing the migration on
-- any legacy row; the print templates also refuse non-hex values at render.
alter table public.organizations
  drop constraint if exists organizations_primary_color_hex;
alter table public.organizations
  add constraint organizations_primary_color_hex
  check (primary_color is null or primary_color ~ '^#[0-9a-fA-F]{6}$') not valid;
