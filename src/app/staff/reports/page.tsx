import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { canFinance } from "@/lib/dashboard";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/staff/page-header";
import { listLocationStaff } from "@/lib/staff-directory";
import { labourEstimateMinutes, formatMinutes } from "@/lib/time-tracking";
import {
  summariseAgedDebtors,
  rollupProductivity,
  vatSummary,
  periodRange,
  utilisationSummary,
  AGED_BUCKETS,
  PERIODS,
  type AgedBucketKey,
  type TimeEntryLite,
  type LabourLineLite,
} from "@/lib/reports";
import { PeriodSelector } from "./period-selector";
import {
  parseWeeklyHours,
  resolveHoursForDate,
  APP_TZ,
  type WeeklyHours,
  type SpecialHours,
} from "@/lib/business-hours";
import { allRows, allRowsFor } from "@/lib/all-rows";
import { FinanceScopeToggle } from "@/components/staff/finance-scope-toggle";
import { csatSummary, type PulseRow } from "@/lib/csat";
import { fetchPeriodMargin, orgLabourCostRate } from "@/lib/margin-data";

export const metadata = { title: "Reports" };

export const dynamic = "force-dynamic";

const OLDEST = 10; // unpaid invoices listed here; the invoice list has the rest

const fmt = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

const BUCKET_LABEL: Record<AgedBucketKey, string> = {
  current: "Not due",
  "1-30": "1–30 days",
  "31-60": "31–60 days",
  "60+": "60+ days",
};
const BUCKET_ACCENT: Record<AgedBucketKey, string> = {
  current: "",
  "1-30": "text-ws-amber",
  "31-60": "text-ws-amber",
  "60+": "text-ws-red",
};

function StatCard({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: string }) {
  return (
    <div className="rounded-xl border bg-card p-5">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <p className={`mt-2 text-2xl font-bold tabular-nums ${value === fmt(0) ? "text-muted-foreground" : (accent ?? "")}`}>{value}</p>
      {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ period?: string; scope?: string }> }) {
  const ctx = await requireStaffContext();
  // canFinance covers accountants: hasPermission alone returns false for them
  // on every key, but reports is in their org-wide finance allow-list (the
  // nav already shows it — this page must agree).
  if (!canFinance(ctx.orgRole, (key) => hasPermission(ctx, key), "reports")) {
    return <p className="text-sm text-muted-foreground">You don&apos;t have access to reports.</p>;
  }

  const { period = "this_quarter", scope } = await searchParams;
  const now = new Date();
  const { from, to, key } = periodRange(period, now);
  const fromIso = from.toISOString();
  const toIso = to.toISOString();
  const periodLabel = PERIODS.find((p) => p.key === key)?.label ?? "This quarter";

  // Org finance roles default to all-locations; ?scope=<locationId> drops to a
  // specific branch. Location-only staff stay scoped to their branch.
  const accessibleIds = new Set(ctx.accessibleLocations.map((l) => l.id));
  const selectedBranch = !!ctx.orgRole && scope && scope !== "all" && accessibleIds.has(scope) ? scope : null;
  const orgWide = !!ctx.orgRole && !selectedBranch;
  const branchId = selectedBranch ?? ctx.location.id;
  const branchName = ctx.accessibleLocations.find((l) => l.id === branchId)?.name ?? ctx.location.name;
  const locationIds = orgWide ? ctx.accessibleLocations.map((l) => l.id) : [branchId];
  const scopeColumn = orgWide ? "organization_id" : "location_id";
  const scopeValue = orgWide ? ctx.organization.id : branchId;

  const admin = createAdminClient();

  // Every load below throws when it fails: a zero here would look like a garage that took nothing.
  const must = <T,>(res: { data: T; error: { message: string } | null }) => {
    if (res.error) throw new Error(`Reports: ${res.error.message}`);
    return res.data;
  };
  type UnpaidRow = { id: string; invoice_number: string; total: number; amount_paid: number | null; due_at: string | null; customer: { full_name: string | null } | null };
  type TakingRow = { subtotal: number; vat_amount: number; total: number; job_id: string | null };
  const [unpaid, takings, entries, staffArrays, hours, ratingRows] = await Promise.all([
    allRows<UnpaidRow>((a, b) =>
      admin
        .from("invoices")
        .select("id, invoice_number, total, amount_paid, due_at, customer:customers(full_name)")
        .eq(scopeColumn, scopeValue)
        .eq("status", "sent")
        .order("due_at", { ascending: true })
        .order("id")
        .range(a, b),
    ),
    // Invoices paid in the period, plus a negative row for each refund given in it.
    // The view has no id, so sort on every column read: rows that tie are the same row to us.
    allRows<TakingRow>((a, b) =>
      admin
        .from("takings")
        .select("subtotal, vat_amount, total, job_id")
        .eq(scopeColumn, scopeValue)
        .gte("taken_at", fromIso)
        .lt("taken_at", toIso)
        .order("taken_at")
        .order("job_id")
        .order("total")
        .order("subtotal")
        .order("vat_amount")
        .range(a, b),
    ),
    allRows<{ user_id: string; job_id: string; duration_minutes: number; location_id: string }>((a, b) =>
      admin
        .from("job_time_entries")
        .select("user_id, job_id, duration_minutes, location_id")
        .in("location_id", locationIds)
        .not("duration_minutes", "is", null)
        .gte("started_at", fromIso)
        .lt("started_at", toIso)
        .order("id")
        .range(a, b),
    ),
    // listLocationStaff already folds in org-level members; merge across the
    // in-scope branches to resolve every technician who clocked time.
    Promise.all(locationIds.map((id) => listLocationStaff(id, ctx.organization.id))),
    admin.from("locations").select("id, business_hours").in("id", locationIds).then(must),
    allRows<PulseRow>((a, b) =>
      admin
        .from("review_requests")
        .select("status, score")
        .in("location_id", locationIds)
        .gte("created_at", fromIso)
        .lt("created_at", toIso)
        .order("id")
        .range(a, b),
    ),
  ]);

  const ratings = csatSummary(ratingRows);

  // --- Profitability (#502) — same paid-in-period membership as the money
  // reports, so the numbers reconcile. ---
  const labourRate = await orgLabourCostRate(admin, ctx.organization.id);
  const margin = await fetchPeriodMargin(admin, {
    scopeColumn,
    scopeValue,
    fromIso,
    toIso,
    labourCostRate: labourRate,
  });
  // --- Aged debtors ---
  // Aging is on OUTSTANDING (total − allocated payments, #504) — a
  // part-paid invoice ages only for what's actually left.
  const outstandingOf = (i: UnpaidRow) => Math.round((Number(i.total) - Number(i.amount_paid ?? 0)) * 100) / 100;
  const aged = summariseAgedDebtors(unpaid.map((i) => ({ total: outstandingOf(i), due_at: i.due_at })), now);
  const totalOutstanding = AGED_BUCKETS.reduce((s, k) => s + aged[k].total, 0);

  // --- VAT ---
  const vat = vatSummary(takings);
  const paidRows = takings.filter((r) => r.total > 0);
  const aiv = paidRows.length > 0 ? paidRows.reduce((s, r) => s + Number(r.total), 0) / paidRows.length : null;

  // --- Workshop utilisation ---
  // Hours sold = labour-line hours on jobs whose invoice was paid this period.
  const paidJobIds = [...new Set(paidRows.map((r) => r.job_id).filter(Boolean))] as string[];
  const labourLines = await allRowsFor<LabourLineLite>(paidJobIds, (ids, a, b) =>
    admin.from("job_items").select("quantity, unit_price").in("job_id", ids).eq("type", "labour").order("id").range(a, b),
  );

  // --- Productivity ---
  const jobIds = [...new Set(entries.map((e) => e.job_id))];
  const estimateByJob = new Map<string, number>();
  if (jobIds.length > 0) {
    const labourItems = await allRowsFor<{ job_id: string; type: string; quantity: number }>(jobIds, (ids, a, b) =>
      admin.from("job_items").select("job_id, type, quantity").in("job_id", ids).eq("type", "labour").order("id").range(a, b),
    );
    const grouped = new Map<string, { type: string; quantity: number }[]>();
    for (const it of labourItems) {
      if (!grouped.has(it.job_id)) grouped.set(it.job_id, []);
      grouped.get(it.job_id)!.push({ type: it.type, quantity: it.quantity });
    }
    for (const jid of jobIds) estimateByJob.set(jid, labourEstimateMinutes(grouped.get(jid) ?? []));
  }
  const lite: TimeEntryLite[] = entries.map((e) => ({ userId: e.user_id, jobId: e.job_id, minutes: e.duration_minutes }));
  const productivity = rollupProductivity(lite, estimateByJob);

  // Live periods (this month/quarter/ytd) clamp to today — future days aren't
  // missed capacity yet.
  const capacityEnd = to > now ? now : to;

  // Per-branch weekly hours + any date overrides in the period, so capacity
  // reflects real opening hours (short Saturdays, holiday closures …).
  const fromKey = from.toLocaleDateString("en-CA", { timeZone: APP_TZ });
  const endKey = capacityEnd.toLocaleDateString("en-CA", { timeZone: APP_TZ });
  const weeklyByLoc = new Map<string, WeeklyHours>();
  for (const r of (hours ?? []) as { id: string; business_hours: unknown }[]) {
    weeklyByLoc.set(r.id, parseWeeklyHours(r.business_hours));
  }
  const specialRows = await admin
    .from("location_special_hours")
    .select("location_id, date, is_closed, open_minute, close_minute")
    .in("location_id", locationIds)
    .gte("date", fromKey)
    .lte("date", endKey)
    .then(must);
  const specialByLoc = new Map<string, SpecialHours[]>();
  for (const s of (specialRows ?? []) as {
    location_id: string;
    date: string;
    is_closed: boolean;
    open_minute: number | null;
    close_minute: number | null;
  }[]) {
    if (!specialByLoc.has(s.location_id)) specialByLoc.set(s.location_id, []);
    specialByLoc.get(s.location_id)!.push({
      date: s.date,
      isClosed: s.is_closed,
      openMinute: s.open_minute,
      closeMinute: s.close_minute,
    });
  }

  // Total open hours for a branch across [from, capacityEnd], walking each
  // calendar day and resolving its hours (weekly + exceptions).
  const openHoursInPeriod = (locId: string): number => {
    const weekly = weeklyByLoc.get(locId) ?? {};
    const special = specialByLoc.get(locId) ?? [];
    let minutes = 0;
    const cur = new Date(from);
    while (cur <= capacityEnd) {
      const key = cur.toLocaleDateString("en-CA", { timeZone: APP_TZ });
      const r = resolveHoursForDate(weekly, special, key);
      if (r.open && r.hours) minutes += r.hours.close - r.hours.open;
      cur.setDate(cur.getDate() + 1);
    }
    return minutes / 60;
  };

  const techsByLoc = new Map<string, Set<string>>();
  for (const e of entries) {
    if (!techsByLoc.has(e.location_id)) techsByLoc.set(e.location_id, new Set());
    techsByLoc.get(e.location_id)!.add(e.user_id);
  }
  // Σ (techs × open hours over the period) across branches; folded into
  // techCount so utilisationSummary's × hoursPerDay × workingDays stays at × 1.
  let techOpenHours = 0;
  for (const [locId, techs] of techsByLoc) techOpenHours += techs.size * openHoursInPeriod(locId);
  const techCount = new Set(entries.map((e) => e.user_id)).size;
  const workedMinutes = entries.reduce((s, e) => s + e.duration_minutes, 0);
  const util = utilisationSummary({ workedMinutes, labourLines, techCount: techOpenHours, hoursPerDay: 1, workingDays: 1 });
  const fmtHours = (mins: number) => `${Math.round((mins / 60) * 10) / 10}h`;
  const nameMap = new Map<string, string>();
  for (const arr of staffArrays) for (const s of arr) nameMap.set(s.id, s.name);
  const prodRows = [...productivity.entries()]
    .map(([userId, row]) => ({ name: nameMap.get(userId) ?? "Staff", ...row }))
    .sort((a, b) => b.actualMinutes - a.actualMinutes);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Reports"
        description={
          orgWide
            ? "Money still to come, profit, VAT and time on jobs, across all branches."
            : `Money still to come, profit, VAT and time on jobs at ${branchName}.`
        }
      />
      {ctx.orgRole && ctx.accessibleLocations.length > 1 && (
        <FinanceScopeToggle locations={ctx.accessibleLocations} />
      )}

      {/* Aged debtors */}
      <section className="flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Unpaid invoices</h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {AGED_BUCKETS.map((k) => (
            <StatCard key={k} label={BUCKET_LABEL[k]} value={fmt(aged[k].total)} sub={`${aged[k].count} invoice${aged[k].count === 1 ? "" : "s"}`} accent={BUCKET_ACCENT[k]} />
          ))}
        </div>
        <p className="text-sm text-muted-foreground">Still to be paid: <span className="font-semibold tabular-nums text-foreground">{fmt(totalOutstanding)}</span></p>
        {unpaid.length > 0 && (
          <div className="overflow-x-auto rounded-lg border">
            <table className="phone-cards w-full min-w-[560px] text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Invoice</th>
                  <th className="px-3 py-2 font-medium">Customer</th>
                  <th className="px-3 py-2 font-medium">Due</th>
                  <th className="px-3 py-2 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {unpaid.slice(0, OLDEST).map((i) => (
                  <tr key={i.id} className="border-t">
                    <td className="px-3 py-2 font-mono text-xs">
                      <Link href={`/staff/invoices/${i.id}`} className="underline">{i.invoice_number}</Link>
                    </td>
                    <td className="px-3 py-2">{i.customer?.full_name ?? "—"}</td>
                    <td data-label="Due" className="px-3 py-2 text-muted-foreground">{i.due_at ? new Date(i.due_at).toLocaleDateString("en-GB") : "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums max-sm:order-1">{fmt(outstandingOf(i))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {unpaid.length > OLDEST && (
          <p className="text-sm text-muted-foreground">
            These are the {OLDEST} due longest ago.{" "}
            <Link
              href={`/staff/invoices?status=unpaid${selectedBranch ? `&scope=${selectedBranch}` : ""}`}
              className="underline"
            >
              See all {unpaid.length}
            </Link>
          </p>
        )}
      </section>

      {/* Period-scoped reports */}
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">{periodLabel}</h2>
        <PeriodSelector current={key} />
      </div>

      {/* Profitability (#502) */}
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">Profitability</h3>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <StatCard
            label="Gross profit"
            value={margin.grossProfit !== null ? fmt(margin.grossProfit) : "—"}
            sub={
              margin.grossMarginPct !== null
                ? `${margin.grossMarginPct}% of ${fmt(margin.sell)} · ${margin.jobs} job${margin.jobs === 1 ? "" : "s"}`
                : margin.unknownPartCostCount > 0
                  ? `${margin.unknownPartCostCount} part line${margin.unknownPartCostCount === 1 ? "" : "s"} without a cost`
                  : labourRate === null
                    ? "set what an hour of labour costs you in Settings"
                    : `${margin.jobs} job${margin.jobs === 1 ? "" : "s"}`
            }
            accent={margin.grossProfit !== null && margin.grossProfit < 0 ? "text-ws-red" : ""}
          />
          <StatCard
            label="Labour earned per hour"
            value={margin.effectiveLabourRate !== null ? `${fmt(margin.effectiveLabourRate)}/h` : "—"}
            sub={`${fmt(margin.labourSold)} labour ÷ ${Math.round((margin.clockedMinutes / 60) * 10) / 10}h clocked`}
          />
          <StatCard
            label="Parts margin"
            value={margin.partsMarginPct !== null ? `${margin.partsMarginPct}%` : "—"}
            sub={`${fmt(margin.partsSell)} sold · ${fmt(margin.partsCost)} known cost`}
            accent={margin.partsMarginPct !== null && margin.partsMarginPct < 0 ? "text-ws-red" : ""}
          />
          <StatCard
            label="Average invoice"
            value={aiv !== null ? fmt(aiv) : "—"}
            sub="paid invoices this period"
          />
        </div>
        {margin.byCategory.length > 0 && (
          <div className="overflow-x-auto rounded-lg border">
            <table className="phone-cards w-full min-w-[560px] text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Service type</th>
                  <th className="px-3 py-2 font-medium text-right">Jobs</th>
                  <th className="px-3 py-2 font-medium text-right">Sold (ex VAT)</th>
                  <th className="px-3 py-2 font-medium text-right">Gross profit</th>
                  <th className="px-3 py-2 font-medium text-right">Margin</th>
                </tr>
              </thead>
              <tbody>
                {margin.byCategory.map((c) => (
                  <tr key={c.category} className="border-t">
                    <td className="px-3 py-2 capitalize">{c.category}</td>
                    <td data-label="Jobs" className="px-3 py-2 text-right tabular-nums">{c.jobs}</td>
                    <td data-label="Sold (ex VAT)" className="px-3 py-2 text-right tabular-nums">{fmt(c.sell)}</td>
                    <td data-label="Gross profit" className={`px-3 py-2 text-right tabular-nums ${c.grossProfit !== null && c.grossProfit < 0 ? "text-ws-red" : ""}`}>
                      {c.grossProfit !== null ? fmt(c.grossProfit) : "—"}
                    </td>
                    <td data-label="Margin" className="px-3 py-2 text-right tabular-nums">{c.marginPct !== null ? `${c.marginPct}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Before VAT, for jobs whose invoice was paid in this period, with all the time clocked on them. A
          job counts under the service with its largest labour charge. A dash means a part has no cost or
          the labour cost isn&apos;t set.
        </p>
      </section>

      {ratings.delivered > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">Customer ratings</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatCard label="Average rating" value={ratings.avgScore !== null ? `${ratings.avgScore}★` : "—"} sub="out of 5" />
            <StatCard label="Replies" value={`${ratings.responseRatePct}%`} sub={`${ratings.responded} of ${ratings.delivered} asked`} />
            <StatCard label="Unhappy" value={String(ratings.lowScores)} sub="scored 3 or less" accent={ratings.lowScores > 0 ? "text-ws-amber" : ""} />
          </div>
        </section>
      )}

      {/* VAT */}
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">VAT summary</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Net (ex VAT)" value={fmt(vat.net)} sub={`${vat.count} paid invoice${vat.count === 1 ? "" : "s"}`} />
          <StatCard label="VAT collected" value={fmt(vat.vat)} accent="text-ws-amber" />
          <StatCard label="Gross" value={fmt(vat.gross)} />
        </div>
      </section>

      {/* Workshop utilisation */}
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">How busy the workshop was</h3>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard
            label="Hours sold"
            value={fmtHours(util.soldMinutes)}
            sub="labour on paid invoices"
          />
          <StatCard label="Hours worked" value={fmtHours(util.workedMinutes)} sub="clocked on jobs" />
          <StatCard
            label="Time used"
            value={util.utilisationPct !== null ? `${util.utilisationPct}%` : "—"}
            sub={
              orgWide
                ? `hours worked out of opening hours, ${techCount} technician${techCount === 1 ? "" : "s"} at ${locationIds.length} branches`
                : `hours worked out of opening hours, ${techCount} technician${techCount === 1 ? "" : "s"}`
            }
            accent={util.utilisationPct !== null && util.utilisationPct < 50 ? "text-ws-amber" : ""}
          />
          <StatCard
            label="Efficiency"
            value={util.efficiencyPct !== null ? `${util.efficiencyPct}%` : "—"}
            sub="hours sold out of hours worked"
            accent={util.efficiencyPct !== null && util.efficiencyPct < 80 ? "text-ws-amber" : ""}
          />
          <StatCard
            label="Labour per hour worked"
            value={util.revenuePerWorkedHour !== null ? fmt(util.revenuePerWorkedHour) : "—"}
            sub={`${fmt(util.labourRevenue)} of labour`}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Opening hours are the ones in{" "}
          <Link href="/staff/settings?tab=business" className="underline">Settings</Link>, less days you were
          closed, for each technician who clocked time in this period. Hours sold are the labour on jobs
          whose invoice was paid in it.
        </p>
      </section>

      {/* Technician productivity */}
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">Time against estimate</h3>
        {prodRows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No clocked time in this period.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="phone-cards w-full min-w-[560px] text-sm">
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="px-3 py-2 font-medium">Technician</th>
                  <th className="px-3 py-2 font-medium text-right">Jobs</th>
                  <th className="px-3 py-2 font-medium text-right">Clocked</th>
                  <th className="px-3 py-2 font-medium text-right">Estimate</th>
                  <th className="px-3 py-2 font-medium text-right">Over or under</th>
                </tr>
              </thead>
              <tbody>
                {prodRows.map((r) => {
                  const variance = r.actualMinutes - r.estimateMinutes;
                  const over = r.estimateMinutes > 0 && variance > 0;
                  return (
                    <tr key={r.name} className="border-t">
                      <td className="px-3 py-2">{r.name}</td>
                      <td data-label="Jobs" className="px-3 py-2 text-right tabular-nums">{r.jobCount}</td>
                      <td data-label="Clocked" className="px-3 py-2 text-right tabular-nums">{formatMinutes(r.actualMinutes)}</td>
                      <td data-label="Estimate" className="px-3 py-2 text-right tabular-nums text-muted-foreground">{r.estimateMinutes > 0 ? formatMinutes(r.estimateMinutes) : "—"}</td>
                      <td data-label="Over or under" className={`px-3 py-2 text-right tabular-nums ${over ? "text-ws-amber" : variance < 0 ? "text-ws-green" : ""}`}>
                        {r.estimateMinutes > 0 ? `${variance >= 0 ? "+" : "−"}${formatMinutes(Math.abs(variance))}` : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
