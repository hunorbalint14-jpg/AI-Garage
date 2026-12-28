import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { setupCopilotRefusal } from "@/lib/setup-copilot-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { readDepositMinTotal, readLabourChargeRate } from "@/lib/settings-writes";
import { SettingsForm } from "./settings-form";
import { AddLocationForm } from "./add-location-form";
import { LocationsManager } from "./locations-manager";
import { BusinessHoursForm } from "./business-hours-form";
import { SpecialHoursSection, type SpecialHoursRow } from "./special-hours-section";
import { PasskeysSection, type PasskeyRow } from "./passkeys-section";
import { PaymentsSection } from "./payments-section";
import { VatSection } from "./vat-section";
import { QuoteDepositSection } from "./quote-deposit-section";
import { WorkAuthSection } from "./work-auth-section";
import { CostingSection } from "./costing-section";
import { PartsPricingSection } from "./parts-pricing-section";
import { parseMarkupRules } from "@/lib/parts-pricing";
import { QuoteValiditySection } from "./quote-validity-section";
import { QuoteRemindersSection } from "./quote-reminders-section";
import { AccountingSection, type AccountingConnectionView, type AccountingHealthView } from "./accounting-section";
import { getConnectionStatus } from "@/lib/accounting/connection";
import { getBooksHealth } from "@/lib/accounting/health";
import { PROVIDER_LABELS } from "@/lib/accounting/types";
import { FinanceSection } from "./finance-section";
import { NoShowFeeSection } from "./no-show-fee-section";
import { InspectionVisitsSection } from "./inspection-visits-section";
import { parseVisitSettings } from "@/lib/visits";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { hasPermission } from "@/lib/permissions";
import { SermiCard, type SermiView } from "./sermi-card";
import { EvQualsRoster, type StaffQualView } from "./ev-quals-roster";
import { listLocationStaff } from "@/lib/staff-directory";
import { parseWeeklyHours, APP_TZ } from "@/lib/business-hours";
import { isHvQualified, qualExpired } from "@/lib/ev-readiness";
import type { FinanceConfigView } from "./finance-actions";
import { SettingsTabs, isSettingsTab } from "./settings-tabs";
import { SiteSection } from "./site-section";
import { MtdReadinessCard } from "./mtd-readiness-card";
import { getMtdReadiness } from "@/lib/mtd-readiness";

export const metadata = { title: "Settings" };

type LocationRow = { id: string; slug: string; name: string; address: string | null; invoice_prefix: string | null; mot_subcontracted: boolean | null; live_at: string | null; created_at: string };

const ROOT = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localtest.me:3000";
const ROOT_HOST = ROOT.split(":")[0];

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { tab: tabParam } = await searchParams;
  const tab = isSettingsTab(tabParam) ? tabParam : "business";

  const ctx = await requireStaffContext();

  const admin = createAdminClient();
  const [orgRes, locationsRes, currentLocRes, passkeysRes, financeRes, labourChargeRate, depositMinTotal] = await Promise.all([
    admin
      .from("organizations")
      .select("name, primary_color, logo_url, slug, phone, google_review_url, privacy_policy_url, dpa_version, dpa_accepted_at, stripe_account_id, stripe_charges_enabled, stripe_payouts_enabled, stripe_details_submitted, quote_deposit_pct, quote_validity_days, quote_reminders_enabled, quote_reminder_days, quote_reminder_max, no_show_fee_pence, vat_registered, vat_number, business_structure, authorisation_terms, variation_threshold_pct, labour_cost_rate, parts_markup_rules, parts_target_margin_pct")
      .eq("id", ctx.organization.id)
      .single(),
    admin
      .from("locations")
      .select("id, slug, name, address, invoice_prefix, mot_subcontracted, live_at, created_at")
      .eq("organization_id", ctx.organization.id)
      .order("created_at", { ascending: true }),
    admin
      .from("locations")
      .select("business_hours, inspection_visits")
      .eq("id", ctx.location.id)
      .single(),
    admin
      .from("webauthn_credentials")
      .select("credential_id, device_name, created_at, last_used_at")
      .eq("user_id", ctx.user.id)
      .order("created_at", { ascending: false }),
    admin
      .from("finance_provider_configs")
      .select("provider, enabled, demo_mode, min_amount, api_key_encrypted, secret_encrypted")
      .eq("organization_id", ctx.organization.id)
      .eq("provider", "bumper")
      .maybeSingle(),
    readLabourChargeRate(admin, ctx.organization.id),
    readDepositMinTotal(admin, ctx.organization.id),
  ]);

  const org = orgRes.data;
  const locations = (locationsRes.data ?? []) as LocationRow[];
  // The copilot is for the account owner only, unlike the rest of this page.
  const guidedSetup = tab === "locations" && (await setupCopilotRefusal(ctx)) === null;
  const isOwner = ctx.orgRole === "owner" || ctx.orgRole === "admin";
  const weeklyHours = parseWeeklyHours((currentLocRes.data as { business_hours?: unknown } | null)?.business_hours);
  const passkeys = (passkeysRes.data ?? []) as PasskeyRow[];

  // Upcoming one-off overrides (today onward) for the active branch.
  const todayKey = new Date().toLocaleDateString("en-CA", { timeZone: APP_TZ });
  const { data: specialRows } = await admin
    .from("location_special_hours")
    .select("id, date, is_closed, open_minute, close_minute, note")
    .eq("location_id", ctx.location.id)
    .gte("date", todayKey)
    .order("date", { ascending: true });
  const specialHours = (specialRows ?? []) as SpecialHoursRow[];

  // Mini-site row (#507) — only fetched when the Website tab is open.
  type SiteRow = { published: boolean; sections: unknown; strapline: string | null; about: string | null; gallery_paths: string[] | null };
  let siteRow: SiteRow | null = null;
  let siteGallery: { path: string; url: string }[] = [];
  if (tab === "website") {
    const { data } = await admin
      .from("org_sites")
      .select("published, sections, strapline, about, gallery_paths")
      .eq("organization_id", ctx.organization.id)
      .maybeSingle();
    siteRow = data as SiteRow | null;
    siteGallery = (siteRow?.gallery_paths ?? []).map((p) => ({
      path: p,
      url: admin.storage.from("site-gallery").getPublicUrl(p).data.publicUrl,
    }));
  }
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "ai-garage.co.uk";
  const siteUrl = `${rootDomain.includes("localtest") || rootDomain.includes("localhost") ? "http" : "https"}://${ctx.organization.slug}.${rootDomain}/`;

  // Accounting connection + books health (#501) — only fetched when the
  // Integrations tab is open.
  let accountingConnection: AccountingConnectionView | null = null;
  let accountingHealth: AccountingHealthView | null = null;
  if (tab === "integrations") {
    const status = await getConnectionStatus(ctx.organization.id);
    if (status) {
      accountingConnection = {
        provider: status.provider,
        label: PROVIDER_LABELS[status.provider],
        displayName: status.displayName,
        connectedAt: status.connectedAt,
        needsReconnect: status.needsReconnect,
        lastRefreshError: status.lastRefreshError,
      };
      accountingHealth = await getBooksHealth(ctx.organization.id, status.connectedAt);
    }
  }

  const stripeAccountId = (org as { stripe_account_id?: string | null } | null)?.stripe_account_id;
  const stripeChargesEnabled = !!(org as { stripe_charges_enabled?: boolean } | null)?.stripe_charges_enabled;

  type FinanceRow = { provider: "bumper"; enabled: boolean; demo_mode: boolean; min_amount: number; api_key_encrypted: string | null; secret_encrypted: string | null };
  const financeRow = financeRes.data as FinanceRow | null;
  // Credentials are write-only: the client only learns whether they exist.
  const financeView: FinanceConfigView | null = financeRow
    ? {
        provider: financeRow.provider,
        enabled: financeRow.enabled,
        demoMode: financeRow.demo_mode,
        minAmount: Number(financeRow.min_amount) || 0,
        hasCredentials: !!(financeRow.api_key_encrypted && financeRow.secret_encrypted),
      }
    : null;

  // Compliance tab data (SERMI + EV qualification roster) — only fetched when
  // that tab is open, since most Settings visits don't need it.
  let sermi: SermiView | null = null;
  let evRows: StaffQualView[] = [];
  if (tab === "compliance") {
    const [readinessRes, qualsRes, staffList] = await Promise.all([
      admin
        .from("location_ev_readiness")
        .select("sermi_status, sermi_reference, sermi_expires_at, notes")
        .eq("location_id", ctx.location.id)
        .maybeSingle(),
      admin
        .from("location_users")
        .select("user_id, ev_level, ev_certified_at, ev_expires_at")
        .eq("location_id", ctx.location.id),
      listLocationStaff(ctx.location.id, ctx.organization.id),
    ]);
    sermi = {
      status: (readinessRes.data?.sermi_status as SermiView["status"]) ?? "not_applied",
      reference: readinessRes.data?.sermi_reference ?? "",
      expiresAt: readinessRes.data?.sermi_expires_at ?? "",
      notes: readinessRes.data?.notes ?? "",
    };
    type QualRow = { user_id: string; ev_level: number | null; ev_certified_at: string | null; ev_expires_at: string | null };
    const qualByUser = new Map(((qualsRes.data ?? []) as QualRow[]).map((q) => [q.user_id, q]));
    evRows = staffList.map((s) => {
      const q = qualByUser.get(s.id);
      return {
        userId: s.id,
        name: s.name,
        level: q?.ev_level ?? 0,
        certifiedAt: q?.ev_certified_at ?? "",
        expiresAt: q?.ev_expires_at ?? "",
        expired: qualExpired(q?.ev_expires_at),
      };
    });
  }
  const evQualifiedCount = evRows.filter((r) => isHvQualified(r.level) && !r.expired).length;

  return (
    <div className="flex flex-col gap-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Manage your organisation&apos;s configuration.
        </p>
      </div>

      <SettingsTabs active={tab} />

      {/* Tab content stays in a narrow column (forms read best); the header and
          tab bar above use the wider page width so all tabs fit on one row. */}
      <div className="flex flex-col gap-6 max-w-2xl">
      {/* ── Business ─────────────────────────────────────────────── */}
      {tab === "business" && (
        <>
          <SettingsForm
            initialName={org?.name ?? ""}
            initialColor={org?.primary_color ?? "#1f2937"}
            initialLogoUrl={org?.logo_url ?? ""}
            initialPhone={(org as { phone?: string | null } | null)?.phone ?? ""}
            initialGoogleReviewUrl={(org as { google_review_url?: string | null } | null)?.google_review_url ?? ""}
            initialPrivacyPolicyUrl={(org as { privacy_policy_url?: string | null } | null)?.privacy_policy_url ?? ""}
            canEdit={isOwner}
          />
          {isOwner && (
            <section className="flex flex-col gap-2 rounded-lg border p-4">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
                AI assistant
              </h2>
              <p className="text-xs text-muted-foreground">
                The answers you gave at setup shape how the AI receptionist, reminders, campaigns and
                diagnostics talk about your garage and what they offer. Update them anytime.
              </p>
              <div>
                {/* Plain link: a soft navigation keeps the staff menu around the full-screen setup page. */}
                <a
                  href="/staff/onboarding"
                  className="inline-flex items-center rounded-md border px-3 py-1.5 text-sm hover:bg-muted/40"
                >
                  Edit AI setup →
                </a>
              </div>
            </section>
          )}
        </>
      )}

      {/* ── Website (#507) ───────────────────────────────────────── */}
      {tab === "website" && (
        <SiteSection
          initial={{
            published: siteRow?.published ?? false,
            sections: (siteRow?.sections as Record<string, boolean> | null) ?? {},
            strapline: siteRow?.strapline ?? "",
            about: siteRow?.about ?? "",
            gallery: siteGallery,
          }}
          siteUrl={siteUrl}
          canManage={isOwner}
        />
      )}

      {/* ── Booking ──────────────────────────────────────────────── */}
      {tab === "booking" && (
        <>
          {ctx.accessibleLocations.length > 1 && (
            <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
              Editing{" "}
              <span className="font-medium text-foreground">{ctx.location.name}</span>. Use the branch
              switcher in the top bar to configure a different branch.
            </p>
          )}
          <BusinessHoursForm initialWeekly={weeklyHours} canEdit={isOwner} />

          <SpecialHoursSection initial={specialHours} canEdit={isOwner} />

          {(await isFeatureEnabled("evhc")) && (
            <InspectionVisitsSection
              key={ctx.location.id}
              locationId={ctx.location.id}
              locationName={ctx.location.name}
              initial={parseVisitSettings((currentLocRes.data as { inspection_visits?: unknown } | null)?.inspection_visits)}
              canManage={hasPermission(ctx, "org_settings")}
              canMeasure={!!process.env.GOOGLE_MAPS_API_KEY}
            />
          )}

          <section className="flex flex-col gap-3 rounded-lg border p-4">
            <div>
              <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
                Booking widget
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Embed this on your website so customers can request appointments directly.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              {locations.map((l) => (
                <div key={l.id} className="flex flex-col gap-1">
                  <p className="text-xs font-medium text-muted-foreground">{l.name}</p>
                  <pre className="rounded-md bg-muted px-3 py-2 text-xs font-mono whitespace-pre-wrap break-all select-all">
{`<iframe
  src="https://${ctx.organization.slug}.${ROOT_HOST}/book?branch=${l.slug}"
  width="100%"
  height="680"
  style="border:none;border-radius:16px;box-shadow:0 4px 20px rgba(0,0,0,0.08)"
  title="Book an appointment at ${org?.name ?? ""}"
  loading="lazy">
</iframe>`}
                  </pre>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* ── Payments & Quotes ────────────────────────────────────── */}
      {tab === "payments" && (
        <>
          <PaymentsSection
            hasStripeAccount={!!stripeAccountId}
            chargesEnabled={stripeChargesEnabled}
            payoutsEnabled={!!(org as { stripe_payouts_enabled?: boolean } | null)?.stripe_payouts_enabled}
            detailsSubmitted={!!(org as { stripe_details_submitted?: boolean } | null)?.stripe_details_submitted}
            canManage={isOwner}
          />

          <VatSection
            vatRegistered={(org as { vat_registered?: boolean | null } | null)?.vat_registered !== false}
            vatNumber={(org as { vat_number?: string | null } | null)?.vat_number ?? ""}
            businessStructure={(org as { business_structure?: string | null } | null)?.business_structure ?? ""}
            activeLocationName={ctx.location.name}
            invoicePrefix={locations.find((l) => l.id === ctx.location.id)?.invoice_prefix ?? ""}
            motSubcontracted={locations.find((l) => l.id === ctx.location.id)?.mot_subcontracted === true}
            canManage={isOwner}
          />

          <CostingSection
            initialRate={((org as { labour_cost_rate?: number | null } | null)?.labour_cost_rate ?? null) as number | null}
            initialChargeRate={labourChargeRate}
            canManage={isOwner}
          />

          <PartsPricingSection
            initialBands={parseMarkupRules((org as { parts_markup_rules?: unknown } | null)?.parts_markup_rules)}
            initialTarget={(org as { parts_target_margin_pct?: number | null } | null)?.parts_target_margin_pct ?? null}
            canEdit={isOwner}
          />

          <WorkAuthSection
            initialTerms={(org as { authorisation_terms?: string | null } | null)?.authorisation_terms ?? null}
            initialThresholdPct={Number((org as { variation_threshold_pct?: number | null } | null)?.variation_threshold_pct ?? 10)}
            canManage={isOwner}
          />

          <QuoteDepositSection
            initialPct={Number((org as { quote_deposit_pct?: number | null } | null)?.quote_deposit_pct ?? 0)}
            initialMinTotal={depositMinTotal}
            canManage={isOwner}
            stripeActive={!!stripeAccountId && stripeChargesEnabled}
          />

          <QuoteValiditySection
            initialDays={Number((org as { quote_validity_days?: number | null } | null)?.quote_validity_days ?? 30)}
            canManage={isOwner}
          />

          <QuoteRemindersSection
            initialEnabled={(org as { quote_reminders_enabled?: boolean | null } | null)?.quote_reminders_enabled ?? true}
            initialDays={((org as { quote_reminder_days?: number[] | null } | null)?.quote_reminder_days ?? [3, 7]).map(Number)}
            initialMax={Number((org as { quote_reminder_max?: number | null } | null)?.quote_reminder_max ?? 2)}
            canManage={isOwner}
          />

          <NoShowFeeSection
            initialFeePence={Number((org as { no_show_fee_pence?: number | null } | null)?.no_show_fee_pence ?? 0)}
            canManage={isOwner}
            stripeActive={!!stripeAccountId && stripeChargesEnabled}
          />

          <FinanceSection initial={financeView} canManage={isOwner} />
        </>
      )}

      {/* ── Integrations ─────────────────────────────────────────── */}
      {tab === "integrations" && (
        <>
          <AccountingSection
            connection={accountingConnection}
            health={accountingHealth}
            canManage={isOwner}
          />
          <MtdReadinessCard readiness={await getMtdReadiness(ctx.organization.id)} />
        </>
      )}

      {/* ── Compliance ───────────────────────────────────────────── */}
      {tab === "compliance" && sermi && (
        <>
          {ctx.accessibleLocations.length > 1 && (
            <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
              SERMI &amp; EV qualifications shown for{" "}
              <span className="font-medium text-foreground">{ctx.location.name}</span>. Use the branch
              switcher in the top bar to configure a different branch.
            </p>
          )}
          <SermiCard sermi={sermi} canManage={isOwner} />

          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
                Technician EV qualifications
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  evQualifiedCount > 0 ? "bg-ws-green-bg text-ws-green" : "bg-ws-amber-bg text-ws-amber"
                }`}
              >
                {evQualifiedCount} HV-qualified
              </span>
            </div>
            <EvQualsRoster rows={evRows} />
            <p className="text-xs text-muted-foreground">
              Levels follow IMI TechSafe. Level 2 or above (in date) qualifies a technician for
              high-voltage work — flag those jobs with the high-voltage toggle on the job card.
              {isOwner && (
                <>
                  {" "}Set each technician&apos;s qualification on the{" "}
                  <Link href="/staff/staff-members" className="underline">Team page</Link>.
                </>
              )}
            </p>
          </section>

          {/* Tenant data export (#455) — org-wide, so org-level roles only. */}
          {isOwner && (
            <section className="flex flex-col gap-3 rounded-lg border p-4">
              <div>
                <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
                  Your data
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Download everything this organisation holds — yours to take at any time.
                  Exports cover all branches and are recorded in the audit log.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                {(
                  [
                    ["customers", "Customers"],
                    ["vehicles", "Vehicles"],
                    ["invoices", "Invoices"],
                  ] as const
                ).map(([entity, label]) => (
                  <div key={entity} className="flex items-center justify-between gap-3 rounded-md border border-ws-border bg-ws-hover px-3 py-2">
                    <span className="text-sm text-ws-text">{label}</span>
                    <span className="flex gap-2">
                      <a
                        href={`/staff/settings/export?entity=${entity}&format=csv`}
                        className="rounded-[3px] border border-ws-border px-2.5 py-1 font-mono text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-2 no-underline transition-colors hover:text-ws-text"
                      >
                        CSV
                      </a>
                      <a
                        href={`/staff/settings/export?entity=${entity}&format=json`}
                        className="rounded-[3px] border border-ws-border px-2.5 py-1 font-mono text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-2 no-underline transition-colors hover:text-ws-text"
                      >
                        JSON
                      </a>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {/* ── Locations ────────────────────────────────────────────── */}
      {tab === "locations" && (
        <section className="flex flex-col gap-3 rounded-lg border p-4">
          <div>
            <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
              Locations
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Your branches share one website address and customer list.
            </p>
          </div>

          <LocationsManager
            locations={locations}
            primaryLocationId={ctx.organization.primary_location_id}
            canManage={isOwner}
            guidedSetup={guidedSetup}
          />

          {isOwner && <AddLocationForm guidedSetup={guidedSetup} />}
        </section>
      )}

      {/* ── Security & Legal ─────────────────────────────────────── */}
      {tab === "security" && (
        <>
          <PasskeysSection initialPasskeys={passkeys} />

          {isOwner && (
            <section className="flex flex-col gap-2 rounded-lg border p-4">
              <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
                Team roles
              </h2>
              <p className="text-xs text-muted-foreground">
                Manage permission templates: clone system presets (Mechanic, Service Advisor, etc.) or create custom profiles for your shop.
              </p>
              <div>
                <Link
                  href="/staff/settings/team-roles"
                  className="inline-flex items-center rounded-md border px-3 py-1.5 text-sm hover:bg-muted/40"
                >
                  Manage templates →
                </Link>
              </div>
            </section>
          )}

          <section className="rounded-lg border p-4">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 mb-2">
              Data Processing Agreement
            </h2>
            {(org as { dpa_version?: string; dpa_accepted_at?: string } | null)?.dpa_accepted_at ? (
              <p className="text-sm text-muted-foreground">
                Accepted version <span className="font-mono">{(org as { dpa_version?: string }).dpa_version}</span> on{" "}
                {new Date((org as { dpa_accepted_at: string }).dpa_accepted_at).toLocaleString("en-GB")}.{" "}
                <a href="/legal/dpa" target="_blank" rel="noopener noreferrer" className="underline">
                  View DPA
                </a>
              </p>
            ) : (
              <p className="text-sm text-ws-amber dark:text-amber-400">
                DPA not yet accepted.{" "}
                <a href="/staff/dpa-acceptance" className="underline">Accept now</a>
              </p>
            )}
          </section>
        </>
      )}
      </div>
    </div>
  );
}
