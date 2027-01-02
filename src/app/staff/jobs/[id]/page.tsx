import { VISIT_COLUMNS, VisitDetails, type VisitInfo } from "@/components/staff/visit-details";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { readLabourChargeRate } from "@/lib/settings-writes";
import { listLocationStaff } from "@/lib/staff-directory";
import { labourEstimateMinutes, liveActiveMinutes } from "@/lib/time-tracking";
import { TechnicianSelector } from "@/components/staff/technician-selector";
import { hvWarningFor, isHvQualified, qualExpired } from "@/lib/ev-readiness";
import { assignJobTechnician } from "../actions";
import { cachedActiveProducts, cachedActiveServices } from "@/lib/location-cache";
import { JobDetail } from "./job-detail";
import { InspectionCard, inspectionSummary } from "./inspection-card";
import { DocumentsCard } from "./documents/documents-card";
import { listJobDocuments } from "@/lib/job-documents";
import { deferredFindingsForVehicles } from "@/lib/deferred-work";
import { DeferredWorkPanel } from "@/components/staff/deferred-work-panel";
import { latestAuthorisation } from "@/lib/work-auth";
import { AuthorisePanel, type ExistingAuth } from "./authorise-panel";
import { hasPermission } from "@/lib/permissions";
import { computeJobMargin } from "@/lib/margin";
import { MarginStrip } from "./margin-strip";

// Work-authorisation props (#503): current org terms + threshold, the newest
// artefact, and any live re-auth request.
async function orgAuthorisationSettings(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
): Promise<{ terms: string | null; thresholdPct: number }> {
  const { data } = await admin
    .from("organizations")
    .select("authorisation_terms, variation_threshold_pct")
    .eq("id", organizationId)
    .maybeSingle();
  const row = data as { authorisation_terms: string | null; variation_threshold_pct: number | null } | null;
  return { terms: row?.authorisation_terms ?? null, thresholdPct: Number(row?.variation_threshold_pct ?? 10) };
}

async function pendingReauthProp(
  admin: ReturnType<typeof createAdminClient>,
  jobId: string,
): Promise<{ requestedAt: string | null; total: number } | null> {
  const { data } = await admin
    .from("work_authorisations")
    .select("requested_at, authorised_total")
    .eq("job_id", jobId)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const row = data as { requested_at: string | null; authorised_total: number } | null;
  return row ? { requestedAt: row.requested_at, total: Number(row.authorised_total) } : null;
}

async function existingAuthProp(
  admin: ReturnType<typeof createAdminClient>,
  jobId: string,
): Promise<ExistingAuth> {
  const auth = await latestAuthorisation(admin, jobId);
  return auth
    ? { id: auth.id, total: Number(auth.authorised_total), signedName: auth.signed_name, authorisedAt: auth.authorised_at }
    : null;
}
import { isFeatureEnabled } from "@/lib/feature-flags";
import { isPrePurchaseJob } from "@/lib/pre-purchase-server";
import { JobTimeTracking, type TimeEntryView } from "./job-time-tracking";
import { HighVoltageSection } from "./high-voltage-section";
import { OdometerSection } from "./odometer-section";
import { BalancePrompt } from "./tyre-care-prompt";
import { evaluateTyreCare, BALANCE_INTERVAL_MILES, type TyreRecommendation } from "@/lib/tyre-care";
import { loadTyreCareData } from "@/lib/tyre-care-data";
import { recordTitle } from "@/lib/staff-page-title";

export const generateMetadata = ({ params }: { params: Promise<{ id: string }> }) => recordTitle("job", params);

// Live balancing check for the vehicle on the ramp (#596). Never throws — a
// failed read just means no prompt, not a broken job card.
async function balancePromptFor(
  admin: ReturnType<typeof createAdminClient>,
  vehicleId: string,
  organizationId: string,
): Promise<TyreRecommendation | null> {
  try {
    const [data, { data: vehicle }, { data: org }] = await Promise.all([
      loadTyreCareData(admin, [vehicleId]),
      admin.from("vehicles").select("fuel_type").eq("id", vehicleId).maybeSingle(),
      admin.from("organizations").select("tyre_balance_miles").eq("id", organizationId).maybeSingle(),
    ]);
    const d = data.get(vehicleId);
    if (!d) return null;
    const result = evaluateTyreCare({
      fuelType: (vehicle as { fuel_type: string | null } | null)?.fuel_type ?? null,
      tyreConfig: d.tyreConfig,
      odometerPoints: d.odometerPoints,
      tyreChecks: d.tyreChecks,
      motAdvisories: d.motAdvisories,
      serviceEvents: d.serviceEvents,
      visits: d.visits,
      thresholds: {
        balanceMiles:
          (org as { tyre_balance_miles: number | null } | null)?.tyre_balance_miles ?? BALANCE_INTERVAL_MILES,
      },
    });
    return result.recommendations.find((r) => r.serviceType === "balance") ?? null;
  } catch (err) {
    console.error("[tyre-care] balance prompt failed", { vehicleId, err });
    return null;
  }
}

type Job = {
  id: string;
  status: string;
  description: string | null;
  notes: string | null;
  created_at: string;
  completed_at: string | null;
  location_id: string;
  booking_id: string | null;
  assigned_to: string | null;
  high_voltage: boolean;
  odometer_miles: number | null;
  customer: { id: string; full_name: string | null; email: string | null; phone: string | null } | null;
  vehicle: { id: string; registration: string; make: string | null; model: string | null; year: number | null; customer_id: string | null } | null;
};

type JobItem = {
  id: string;
  description: string;
  quantity: number;
  unit_price: number;
  type: string;
  vat_rate: number;
  vat_treatment: string | null;
  unit_cost: number | null;
  service_id: string | null;
  created_at: string;
};

// Document summaries run after the response, inside this page's server actions.
export const maxDuration = 300;

export default async function JobDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const ctx = await requireStaffContext();
  const admin = createAdminClient();
  const [evhcEnabled, tyreCareEnabled, documentsEnabled, summariesEnabled] = await Promise.all([
    isFeatureEnabled("evhc"),
    isFeatureEnabled("tyre_care"),
    isFeatureEnabled("job_documents"),
    isFeatureEnabled("job_document_summaries"),
  ]);

  const [jobRes, itemsRes, products, cachedServices, quotesRes, staff, timeRes, labourRate, orgRes] = await Promise.all([
    admin
      .from("jobs")
      .select(
        "id, status, description, notes, created_at, completed_at, location_id, booking_id, assigned_to, high_voltage, odometer_miles, customer:customers(id, full_name, email, phone), vehicle:vehicles(id, registration, make, model, year, customer_id)",
      )
      .eq("id", id)
      .maybeSingle(),
    admin
      .from("job_items")
      .select("id, description, quantity, unit_price, type, vat_rate, vat_treatment, unit_cost, service_id, created_at")
      .eq("job_id", id)
      .order("created_at", { ascending: true }),
    cachedActiveProducts(ctx.location.id),
    cachedActiveServices(ctx.location.id),
    admin
      .from("quotes")
      .select(
        "id, status, title, total, created_at, sent_at, viewed_at, viewed_count, responded_at, expires_at, decline_reason",
      )
      .eq("job_id", id)
      .order("created_at", { ascending: false }),
    listLocationStaff(ctx.location.id, ctx.organization.id),
    admin
      .from("job_time_entries")
      .select("id, user_id, started_at, ended_at, duration_minutes, status, active_minutes, segment_started_at, job_item_id")
      .eq("job_id", id)
      .order("started_at", { ascending: true }),
    readLabourChargeRate(admin, ctx.organization.id),
    admin.from("organizations").select("vat_registered").eq("id", ctx.organization.id).maybeSingle(),
  ]);

  const job = jobRes.data as Job | null;
  if (!job || job.location_id !== ctx.location.id) notFound();

  // HV qualification check for the warning banner (cheap: only when flagged).
  const { data: quals } = job.high_voltage
    ? await admin
        .from("location_users")
        .select("user_id, ev_level, ev_expires_at")
        .eq("location_id", ctx.location.id)
        .not("ev_level", "is", null)
    : { data: [] };
  type QualRow = { user_id: string; ev_level: number; ev_expires_at: string | null };
  const qualRows = (quals ?? []) as QualRow[];
  const assigneeQual = job.assigned_to
    ? (qualRows.find((q) => q.user_id === job.assigned_to) ?? null)
    : null;

  const { data: visit } = job.booking_id
    ? await admin.from("bookings").select(VISIT_COLUMNS).eq("id", job.booking_id).maybeSingle()
    : { data: null };

  const items = (itemsRes.data ?? []) as JobItem[];
  const productOptions = products.map((p) => ({
    id: p.id,
    name: p.name,
    unit_price: p.unit_price,
    category: p.category ?? "",
  }));
  const services = cachedServices.map((s) => ({
    id: s.id,
    name: s.name,
    price: s.price,
    vat_included: s.vat_included !== false,
    vat_treatment: s.vat_treatment ?? "standard",
    category: s.category ?? "",
  }));
  const quotes = (quotesRes.data ?? []) as {
    id: string;
    status: string;
    title: string | null;
    total: number;
    created_at: string;
    sent_at: string | null;
    viewed_at: string | null;
    viewed_count: number;
    responded_at: string | null;
    expires_at: string;
    decline_reason: string | null;
  }[];

  // Time-tracking view: resolve worker names + compute active minutes now.
  const staffNames = new Map(staff.map((s) => [s.id, s.name]));
  const isManager = ctx.orgRole === "owner" || ctx.orgRole === "admin";
  const now = new Date().toISOString();
  const timeEntries: TimeEntryView[] = (
    (timeRes.data ?? []) as {
      id: string;
      user_id: string;
      duration_minutes: number | null;
      status: string;
      active_minutes: number;
      segment_started_at: string | null;
      job_item_id: string | null;
    }[]
  ).map((e) => ({
    id: e.id,
    userId: e.user_id,
    lineId: e.job_item_id,
    userName: staffNames.get(e.user_id) ?? "Staff",
    status: e.status,
    minutes: liveActiveMinutes(
      { status: e.status, active_minutes: e.active_minutes, segment_started_at: e.segment_started_at, duration_minutes: e.duration_minutes },
      now,
    ),
    canAdjust: e.user_id === ctx.user.id || isManager,
  }));
  const estimateMinutes = labourEstimateMinutes(items);
  const labourLines = items
    .filter((i) => i.type === "labour")
    .map((i) => ({
      id: i.id,
      description: i.description,
      // A service from the price list has a quantity of 1, not hours.
      estimateMinutes: i.service_id ? null : labourEstimateMinutes([i]),
    }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/staff/jobs" className="text-sm text-muted-foreground underline">
          ← Back to jobs
        </Link>
      </div>

      <JobDetail
        job={job}
        items={items}
        products={productOptions}
        services={services}
        quotes={quotes}
        canSendQuotes={hasPermission(ctx, "quotes_send")}
        canOrderParts={hasPermission(ctx, "products")}
        canInvoice={hasPermission(ctx, "invoices")}
        canRequestReview={hasPermission(ctx, "reminders")}
        // Someone having a car inspected before they buy it has nothing to collect.
        collectsCar={job.vehicle?.customer_id === job.customer?.id && !visit?.visit_postcode}
        labourRate={labourRate}
        vatRegistered={orgRes.data?.vat_registered !== false}
      >
        <section className="rounded-lg border p-4">
          <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 mb-3">
            Assigned technician
          </h2>
          <TechnicianSelector
            entityId={job.id}
            staff={staff}
            currentUserId={job.assigned_to}
            assignAction={assignJobTechnician}
          />
        </section>

        <OdometerSection jobId={job.id} initialMiles={job.odometer_miles} />

        {tyreCareEnabled &&
          job.vehicle &&
          (await (async () => {
            const rec = await balancePromptFor(admin, job.vehicle!.id, ctx.organization.id);
            return rec ? <BalancePrompt recommendation={rec} /> : null;
          })())}

        {visit && <VisitDetails visit={visit as unknown as VisitInfo} />}

        <HighVoltageSection
          jobId={job.id}
          initialHighVoltage={job.high_voltage}
          warning={hvWarningFor({
            highVoltage: job.high_voltage,
            assigneeName: job.assigned_to ? (staffNames.get(job.assigned_to) ?? "Assigned technician") : null,
            assigneeLevel: assigneeQual?.ev_level ?? null,
            assigneeExpiresAt: assigneeQual?.ev_expires_at ?? null,
            locationHasQualified: qualRows.some((q) => isHvQualified(q.ev_level) && !qualExpired(q.ev_expires_at)),
          })}
        />

        <JobTimeTracking
          jobId={job.id}
          entries={timeEntries}
          lines={labourLines}
          estimateMinutes={estimateMinutes}
          currentUserId={ctx.user.id}
        />

        {/* Per-job P&L (#502) — revenue-permission roles only. */}
        {hasPermission(ctx, "revenue") &&
          (await (async () => {
            const { data: orgRow } = await admin
              .from("organizations")
              .select("labour_cost_rate")
              .eq("id", ctx.organization.id)
              .maybeSingle();
            const rate = (orgRow as { labour_cost_rate: number | null } | null)?.labour_cost_rate ?? null;
            const clocked = timeEntries.reduce((s, t) => s + (t.minutes ?? 0), 0);
            const margin = computeJobMargin(
              items.map((it) => ({
                type: it.type,
                quantity: it.quantity,
                unit_price: it.unit_price,
                unit_cost: it.unit_cost,
              })),
              clocked,
              rate !== null ? Number(rate) : null,
            );
            return <MarginStrip margin={margin} rateConfigured={rate !== null} />;
          })())}

        {await (async () => {
          const settings = await orgAuthorisationSettings(admin, ctx.organization.id);
          return (
            <AuthorisePanel
              jobId={job.id}
              items={items.map((it) => ({
                description: it.description,
                type: it.type,
                quantity: it.quantity,
                unit_price: it.unit_price,
                vat_rate: it.vat_rate ?? 20,
              }))}
              terms={settings.terms}
              thresholdPct={settings.thresholdPct}
              customerName={job.customer?.full_name ?? null}
              existing={await existingAuthProp(admin, job.id)}
              pendingReauth={await pendingReauthProp(admin, job.id)}
            />
          );
        })()}

        {documentsEnabled && hasPermission(ctx, "bookings") && (
          <DocumentsCard
            jobId={job.id}
            documents={await listJobDocuments(admin, job.id)}
            summariesEnabled={summariesEnabled}
            jobRegistration={job.vehicle?.registration ?? null}
          />
        )}

        {evhcEnabled && (
          <InspectionCard
            jobId={job.id}
            summary={await inspectionSummary(admin, job.id)}
            prePurchase={await isPrePurchaseJob(admin, job.id)}
          />
        )}

        {/* Outstanding advisories from EARLIER checks on this vehicle (#497
            Phase 6) — this job's own check is excluded. */}
        {evhcEnabled && job.vehicle && (
          <DeferredWorkPanel
            findings={(await deferredFindingsForVehicles(admin, [job.vehicle.id], { excludeJobId: job.id })).get(job.vehicle.id) ?? []}
          />
        )}

        {/* MOT disbursement guardrail (VTAXPER48000, docs/mtd-readiness.md
            WS6): a subcontracting branch may only pass on the EXACT amount
            the test centre charged as outside-scope — markup must be a
            separate standard-rated line, else VAT is due on the whole fee. */}
        {await (async () => {
          const hasOutsideScope = items.some(
            (it) => it.vat_treatment === "outside_scope" || (!it.vat_treatment && Number(it.vat_rate) === 0),
          );
          if (!hasOutsideScope) return null;
          const { data: loc } = await admin
            .from("locations")
            .select("mot_subcontracted")
            .eq("id", ctx.location.id)
            .maybeSingle();
          if ((loc as { mot_subcontracted: boolean | null } | null)?.mot_subcontracted !== true) return null;
          return (
            <div className="rounded-md border border-ws-amber/40 bg-ws-amber-bg px-4 py-3">
              <p className="text-sm font-medium text-ws-amber">Subcontracted MOT — check the VAT split</p>
              <p className="text-xs text-muted-foreground mt-1">
                This branch subcontracts MOTs, so the VAT-free line must be exactly what the test
                centre charged you — no more. Charging the customer extra? Add the markup as its own
                standard-rated line, or HMRC treats the whole fee as VATable (VTAXPER48000).
              </p>
            </div>
          );
        })()}
      </JobDetail>
    </div>
  );
}
