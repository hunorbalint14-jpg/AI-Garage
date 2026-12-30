import { isCronAuthorized } from "@/lib/cron/auth";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { recordCronRun } from "@/lib/platform/cron-runs";
import { fetchPeriodMargin, orgLabourCostRate } from "@/lib/margin-data";
import { draftMarginNote } from "@/lib/ai-margin";
import { getOrgAiBrief } from "@/lib/ai-profile";
import { dueUrgency } from "@/lib/customer-insights";
import { allRows } from "@/lib/all-rows";
import { esc } from "@/lib/email-layout";

// Runs every Monday at 08:00 UTC via Vercel Cron.
// Sends a weekly MOT/service due report to org owners and admins.
export const runtime = "nodejs";
export const maxDuration = 60;

const WINDOW_DAYS_DEFAULT = 30;
// Later than this, the car has most likely been sold or gone elsewhere.
const OVERDUE_DAYS = 90;
const MAX_ROWS = 200;

async function getTaskConfig(
  admin: ReturnType<typeof createAdminClient>,
  locationId: string,
): Promise<{ enabled: boolean; window_days: number }> {
  const { data, error } = await admin
    .from("scheduled_tasks")
    .select("enabled, settings")
    .eq("location_id", locationId)
    .eq("task_type", "weekly_digest")
    .maybeSingle();
  if (error) throw new Error(`scheduled tasks: ${error.message}`);
  return {
    enabled: data?.enabled ?? true,
    window_days: ((data?.settings as Record<string, unknown> | null)?.window_days as number) ?? WINDOW_DAYS_DEFAULT,
  };
}

type VehicleRow = {
  id: string;
  location_id: string;
  registration: string;
  make: string | null;
  model: string | null;
  year: number | null;
  mot_expiry: string | null;
  service_due: string | null;
  customer: { full_name: string | null; email: string | null } | null;
};

type LocationRow = {
  id: string;
  name: string;
  organization: { id: string; name: string; logo_url: string | null } | null;
};

function daysUntil(dateStr: string): number {
  return Math.ceil((new Date(dateStr).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}

function marginSection(note: string | null, headline: string | null): string {
  if (!note && !headline) return "";
  return `
<div style="margin:0 0 24px;padding:14px 16px;border:1px solid #e5e7eb;border-radius:8px;background:#f9fafb">
  <p style="margin:0 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:#6b7280">Profitability · last 30 days</p>
  ${headline ? `<p style="margin:0 0 6px;font-weight:600">${esc(headline)}</p>` : ""}
  ${note ? `<p style="margin:0;color:#374151">${esc(note)}</p>` : ""}
</div>`;
}

type DigestRow = { customerName: string; vehicle: string; registration: string; branch: string; type: string; dueDate: string; days: number };

const daysLabel = (days: number) => (days < 0 ? `${-days}d late` : days === 0 ? "Today" : `${days}d`);

// Rows come latest first. The branch column only shows when there is more than one.
function buildDigestHtml(orgName: string, rows: DigestRow[], showBranch: boolean, windowDays: number, logoUrl: string | null, marginHtml = ""): string {
  const today = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  const tableRows = rows
    .slice(0, MAX_ROWS)
    .map((r) => `
      <tr style="border-top:1px solid #e5e7eb">
        <td data-label="Customer" style="padding:8px 12px;font-weight:${r.days <= 7 ? "600" : "400"}">${r.days <= 7 ? "⚠️ " : ""}${esc(r.customerName)}</td>
        <td data-label="Vehicle" style="padding:8px 12px;color:#6b7280">${esc(r.vehicle)}</td>
        <td data-label="Reg" style="padding:8px 12px;font-family:monospace;white-space:nowrap">${esc(r.registration)}</td>${showBranch ? `
        <td data-label="Branch" style="padding:8px 12px">${esc(r.branch)}</td>` : ""}
        <td data-label="Type" style="padding:8px 12px;text-transform:uppercase;font-size:12px;font-weight:600">${r.type}</td>
        <td data-label="Due" style="padding:8px 12px;white-space:nowrap">${r.dueDate}</td>
        <td data-label="Days" style="padding:8px 12px;color:${{ red: "#b91c1c", amber: "#b45309", none: "#374151" }[dueUrgency(r.days)]};font-weight:600;text-align:right;white-space:nowrap">${daysLabel(r.days)}</td>
      </tr>`).join("");

  return `<!DOCTYPE html><html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body { font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; font-size:14px; color:#111827; margin:0; padding:0; background:#f3f4f6; }
  .wrap { max-width:700px; margin:0 auto; padding:32px 24px; background:#ffffff; }
  table { width:100%; border-collapse:collapse; border:1px solid #e5e7eb; border-radius:8px; overflow:hidden; }
  th, td { padding:10px 12px; text-align:left; }
  th { font-size:12px; text-transform:uppercase; letter-spacing:.05em; color:#6b7280; background:#f9fafb; }
  @media only screen and (max-width: 600px) {
    .wrap { padding:20px 12px; }
    table, thead, tbody, th, td, tr { display:block; }
    thead { display:none; }
    tr { border:1px solid #e5e7eb; border-radius:6px; padding:10px; margin-bottom:10px; }
    td { border:none !important; padding:4px 0; text-align:left !important; font-size:13px; }
    td:before { content: attr(data-label) ": "; font-weight:600; color:#6b7280; text-transform:uppercase; font-size:11px; letter-spacing:.05em; }
  }
</style>
</head><body>
<div class="wrap">
${logoUrl ? `<div style="margin:0 0 12px"><img src="${esc(logoUrl)}" alt="${esc(orgName)}" style="max-height:48px;max-width:180px;object-fit:contain;display:block"></div>` : ""}
<h2 style="margin:0 0 4px">${esc(orgName)} — Weekly Due Report</h2>
<p style="margin:0 0 24px;color:#6b7280">${today}</p>
${marginHtml}
<table>
  <thead>
    <tr>
      <th>Customer</th>
      <th>Vehicle</th>
      <th>Reg</th>${showBranch ? "<th>Branch</th>" : ""}
      <th>Type</th>
      <th>Due</th>
      <th style="text-align:right">Days</th>
    </tr>
  </thead>
  <tbody>${tableRows}</tbody>
</table>
<p style="margin:24px 0 0;font-size:12px;color:#9ca3af">Sent every Monday via AI Garage. ${rows.length > MAX_ROWS ? `Showing the first ${MAX_ROWS} of ${rows.length}. ` : ""}MOTs and services due within ${windowDays} days, or up to ${OVERDUE_DAYS} days late.</p>
</div>
</body></html>`;
}

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (!isCronAuthorized(authHeader)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const filterLocationIds = searchParams.get("location_id")?.split(",");

  const admin = createAdminClient();
  const now = new Date();
  const dateIn = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().split("T")[0];

  let locQuery = admin
    .from("locations")
    .select("id, name, organization:organizations!organization_id(id, name, logo_url)");
  if (filterLocationIds) locQuery = locQuery.in("id", filterLocationIds);

  const { data: locations, error: locationsError } = await locQuery.returns<LocationRow[]>();
  if (locationsError) throw new Error(`locations: ${locationsError.message}`);

  const __t0 = Date.now();
  const results = { digests: 0, errors: [] as string[] };

  // Group locations by org to send one digest per org
  type OrgEntry = { org: { id: string; name: string; logo_url: string | null }; locationIds: string[]; locationNames: string[]; locationConfigs: { enabled: boolean; window_days: number }[] };
  const orgMap = new Map<string, OrgEntry>();

  for (const location of locations ?? []) {
    if (!location.organization) continue;
    const orgId = location.organization.id;
    if (!orgMap.has(orgId)) {
      orgMap.set(orgId, { org: location.organization, locationIds: [], locationNames: [], locationConfigs: [] });
    }
    const entry = orgMap.get(orgId)!;
    const cfg = await getTaskConfig(admin, location.id);
    entry.locationIds.push(location.id);
    entry.locationNames.push(location.name);
    entry.locationConfigs.push(cfg);
  }

  for (const { org, locationIds, locationNames, locationConfigs } of orgMap.values()) {
    const anyEnabled = locationConfigs.some((c) => c.enabled);
    if (!anyEnabled) continue;
    const WINDOW_DAYS = Math.max(...locationConfigs.filter((c) => c.enabled).map((c) => c.window_days));
    // Get org owner/admin user IDs
    const { data: orgUsers, error: orgUsersError } = await admin
      .from("org_users")
      .select("user_id")
      .eq("organization_id", org.id);

    if (orgUsersError) throw new Error(`staff: ${orgUsersError.message}`);
    if (!orgUsers?.length) continue;

    // Respect per-user notification prefs (no row = opted in by default).
    const userIds = orgUsers.map((u) => u.user_id);
    const { data: prefs, error: prefsError } = await admin
      .from("staff_notification_prefs")
      .select("user_id, weekly_digest")
      .in("user_id", userIds);
    if (prefsError) throw new Error(`notification settings: ${prefsError.message}`);
    const optedOut = new Set(
      (prefs ?? []).filter((p) => p.weekly_digest === false).map((p) => p.user_id),
    );

    // Resolve emails via auth admin
    const staffEmails: string[] = [];
    for (const { user_id } of orgUsers) {
      if (optedOut.has(user_id)) continue;
      const { data } = await admin.auth.admin.getUserById(user_id);
      if (data.user?.email) staffEmails.push(data.user.email);
    }
    if (!staffEmails.length) continue;

    // Fetch due vehicles across all locations in this org
    const due = (column: string) => `and(${column}.gte.${dateIn(-OVERDUE_DAYS)},${column}.lte.${dateIn(WINDOW_DAYS)})`;
    let vehicles: VehicleRow[];
    try {
      vehicles = await allRows<VehicleRow>((from, to) =>
        admin
          .from("vehicles")
          .select("id, location_id, registration, make, model, year, mot_expiry, service_due, customer:customers!inner(full_name, email)")
          .in("location_id", locationIds)
          .or(`${due("mot_expiry")},${due("service_due")}`)
          .order("id")
          .range(from, to),
      );
    } catch (e) {
      results.errors.push(`${org.id}: ${(e as Error).message}`);
      continue;
    }

    // Build rows
    const rows: DigestRow[] = [];

    for (const v of vehicles) {
      const customerName = v.customer?.full_name ?? "Unknown";
      const vehicle = [v.year, v.make, v.model].filter(Boolean).join(" ") || v.registration;

      for (const type of ["mot", "service"] as const) {
        const dueDate = type === "mot" ? v.mot_expiry : v.service_due;
        if (!dueDate) continue;
        const days = daysUntil(dueDate);
        if (days < -OVERDUE_DAYS || days > WINDOW_DAYS) continue;
        rows.push({
          customerName,
          vehicle,
          registration: v.registration,
          branch: locationNames[locationIds.indexOf(v.location_id)],
          type: type === "mot" ? "MOT" : "Service",
          dueDate: new Date(dueDate).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
          days,
        });
      }
    }

    if (!rows.length) continue;
    rows.sort((a, b) => a.days - b.days);
    const late = rows.filter((r) => r.days < 0).length;

    // Profitability note (#502): last 30 days vs the 30 before, org-wide.
    // Best-effort — any failure just drops the section.
    let marginHtml = "";
    try {
      const rate = await orgLabourCostRate(admin, org.id);
      const d30 = 30 * 24 * 60 * 60 * 1000;
      const [current, previous] = await Promise.all([
        fetchPeriodMargin(admin, {
          scopeColumn: "organization_id",
          scopeValue: org.id,
          fromIso: new Date(now.getTime() - d30).toISOString(),
          toIso: now.toISOString(),
          labourCostRate: rate,
        }),
        fetchPeriodMargin(admin, {
          scopeColumn: "organization_id",
          scopeValue: org.id,
          fromIso: new Date(now.getTime() - 2 * d30).toISOString(),
          toIso: new Date(now.getTime() - d30).toISOString(),
          labourCostRate: rate,
        }),
      ]);
      if (current.jobs > 0) {
        const fmt = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
        const headline =
          current.grossProfit !== null
            ? `${fmt(current.grossProfit)} gross profit${current.grossMarginPct !== null ? ` (${current.grossMarginPct}%)` : ""} · ${current.jobs} job${current.jobs === 1 ? "" : "s"}${current.effectiveLabourRate !== null ? ` · ${fmt(current.effectiveLabourRate)}/h effective labour rate` : ""}`
            : `${fmt(current.sell)} sold across ${current.jobs} job${current.jobs === 1 ? "" : "s"}`;
        let note: string | null = null;
        try {
          const aiBrief = await getOrgAiBrief(admin, org.id).catch(() => null);
          note = await draftMarginNote(
            { current, previous, aiBrief },
            { locationId: locationIds[0], organizationId: org.id, feature: "digest_margin_note" },
          );
        } catch {
          // plain headline still renders
        }
        marginHtml = marginSection(note, headline);
      }
    } catch (e) {
      console.error("[cron/digest] margin section failed", e);
    }

    const counts = [late && `${late} late`, rows.length - late && `${rows.length - late} due in the next ${WINDOW_DAYS} days`].filter(Boolean).join(", ");
    const subject = `${org.name} — MOTs and services: ${counts}`;
    const html = buildDigestHtml(org.name, rows, locationIds.length > 1, WINDOW_DAYS, org.logo_url, marginHtml);
    const text = `Weekly due report for ${org.name}. MOTs and services: ${counts}.`;

    for (const email of staffEmails) {
      const result = await sendEmail({ to: email, subject, text, html });
      if (!result.success) {
        results.errors.push(`${email}: ${result.error}`);
      } else {
        results.digests++;
      }
    }
  }

  console.log("[cron/digest]", results);
  await recordCronRun(admin, "cron/digest", results.errors.length === 0, Date.now() - __t0, `digests ${results.digests}`);
  // Nothing went out, so trying again can't send anyone a second copy.
  if (results.errors.length > 0 && results.digests === 0) {
    return NextResponse.json({ success: false, ...results }, { status: 500 });
  }
  return NextResponse.json({ success: true, ...results });
}
