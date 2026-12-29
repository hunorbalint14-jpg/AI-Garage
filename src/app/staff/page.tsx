import { Suspense } from "react";
import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { hasPermission } from "@/lib/permissions";
import { CardGridSkeleton, BlockSkeleton, TableSkeleton } from "@/components/staff/skeletons";
import { KpiTile } from "@/components/staff/dashboard/kpi-tile";
import { ChipButton } from "@/components/staff/workshop";
import { BayTimeline } from "@/components/staff/workshop/bay-timeline";
import { WeeklyChart } from "@/components/staff/dashboard/weekly-chart";
import { bookedWork, fetchVehicleBookings } from "@/lib/booked-work";
import { AttentionQueue } from "@/components/staff/dashboard/attention-queue";
import { PriorityActions } from "@/components/staff/dashboard/priority-actions";
import { KeepFresh } from "@/components/staff/dashboard/keep-fresh";
import { MyDay } from "@/components/staff/dashboard/my-day";
import { visitSlot } from "./bookings/booking-display";
import { loadSetupChecklist, type SetupChecklist } from "@/lib/setup-checklist";
import { TileChooser } from "@/components/staff/dashboard/tile-chooser";
import { SetupChecklistCard } from "@/components/staff/dashboard/setup-checklist";
import {
  anyWidgetVisible,
  buildPriorityItems,
  classifyAttention,
  dashboardWidgets,
  fmtGBP,
  mostUrgentFirst,
  overdueCarsLabel,
  type BookingSlot,
  type DashboardStatsV2,
  type DashboardTileKey,
} from "@/lib/dashboard";
import { ukInstant, ukDateTime, weekdayOfLocalDate } from "@/lib/business-hours";
import { addDays } from "@/lib/slots";

export const metadata = { title: "Dashboard" };

export const dynamic = "force-dynamic";

// Dashboard-shaped fallback (header line + 8-tile KPI grid + schedule block +
// attention table) so the streamed render swaps in without a layout jump. The
// tile count is a generic shape — per-role counts vary but the swap is brief.
function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-5">
      <div className="mb-1 h-7 w-80 max-w-[70%] animate-pulse rounded bg-white/[0.06]" />
      <CardGridSkeleton count={8} className="grid-cols-1 gap-px min-[400px]:grid-cols-2 md:grid-cols-4" />
      <BlockSkeleton className="h-64" />
      <TableSkeleton rows={6} cols={6} />
    </div>
  );
}

export default async function StaffDashboard() {
  if (!(await isFeatureEnabled("streaming_dashboard"))) return <DashboardContent />;
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <DashboardContent />
    </Suspense>
  );
}

async function DashboardContent() {
  const ctx = await requireStaffContext();
  const admin = createAdminClient();

  const can = (key: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, key);
  const widgets = dashboardWidgets(ctx.orgRole, can);

  // Read on its own so the page still loads before migration 20261229113000
  // runs. If it can't be read, every tile shows.
  const { data: tileRow } = await admin
    .from("organizations")
    .select("dashboard_hidden_tiles")
    .eq("id", ctx.organization.id)
    .maybeSingle();
  const hiddenTiles: string[] = tileRow?.dashboard_hidden_tiles ?? [];
  const shown = (key: DashboardTileKey) => !hiddenTiles.includes(key);

  const now = new Date();
  const todayStr = ukDateTime(now).slice(0, 10);

  const monday = addDays(todayStr, -((weekdayOfLocalDate(todayStr) + 6) % 7));

  const in60 = new Date(now);
  in60.setDate(in60.getDate() + 60);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

  const in3Days = new Date(now);
  in3Days.setDate(in3Days.getDate() + 3);

  const eightWeeksAgo = new Date(now);
  eightWeeksAgo.setDate(eightWeeksAgo.getDate() - 8 * 7);

  const statsRes = await admin.rpc("dashboard_stats_v2", {
    p_location_id: ctx.location.id,
    p_now: now.toISOString(),
    p_today_start: ukInstant(`${todayStr}T00:00`).toISOString(),
    p_today_end: ukInstant(`${todayStr}T23:59:59`).toISOString(),
    p_week_start: ukInstant(`${monday}T00:00`).toISOString(),
    p_week_end: ukInstant(`${addDays(monday, 6)}T23:59:59`).toISOString(),
    p_due_cutoff: in60.toISOString().split("T")[0],
    p_quote_cutoff: in3Days.toISOString(),
    p_month_start: monthStart,
    p_eight_weeks_ago: eightWeeksAgo.toISOString(),
    // Server-derived only — the RPC trusts these (service-role, no RLS).
    p_user_id: ctx.user.id,
    p_include_finance: widgets.revenue,
    p_include_owner: widgets.ownerRow,
  });
  // Zeros here would look like an empty garage, so show the error page instead.
  if (statsRes.error) throw new Error(`dashboard_stats_v2: ${statsRes.error.message}`);
  const stats = statsRes.data as DashboardStatsV2;

  let deferredOpen = 0;
  if (widgets.revenue) {
    const { data, error } = await admin
      .from("deferred_work")
      .select("price")
      .eq("location_id", ctx.location.id)
      .eq("status", "open");
    if (error) throw new Error(`deferred_work: ${error.message}`);
    deferredOpen = (data ?? []).reduce((sum, r) => sum + Number(r.price ?? 0), 0);
  }

  // The stats RPC adds up invoice totals, so take off what's already been paid
  // towards them (deposits, part-payments). Reports shows the same balance.
  if (stats.invoices_open.sent_count + stats.invoices_open.draft_count > 0) {
    const { data, error } = await admin
      .from("invoices")
      .select("status, amount_paid")
      .eq("location_id", ctx.location.id)
      .in("status", ["draft", "sent"])
      .gt("amount_paid", 0);
    if (error) throw new Error(`invoices: ${error.message}`);
    for (const i of data ?? []) {
      stats.invoices_open[i.status === "draft" ? "draft_total" : "sent_total"] -= Number(i.amount_paid);
    }
  }

  // The stats RPC predates visits, so where today's are is one small query.
  const visits: Record<string, ReturnType<typeof visitSlot>> = {};
  const dayIds = [...stats.today_bookings, ...(stats.my_day?.bookings ?? [])].map((b) => b.id);
  if (dayIds.length > 0) {
    const { data: visitRows, error } = await admin
      .from("bookings")
      .select("id, visit_postcode, visit_address, visit_travel_minutes")
      .in("id", dayIds)
      .not("visit_postcode", "is", null);
    if (error) throw new Error(`bookings: ${error.message}`);
    for (const v of visitRows ?? []) visits[v.id] = visitSlot(v);
  }

  const vehicleBookings = await fetchVehicleBookings(admin, stats.attention_vehicles.map((v) => v.id));
  const attentionVehicles = mostUrgentFirst(
    stats.attention_vehicles.map((v) => ({ ...v, booked: bookedWork(vehicleBookings.get(v.id)) })),
  );
  const openInvoicesValue = Number(stats.invoices_open.draft_total) + Number(stats.invoices_open.sent_total);
  const activeJobs = stats.active_jobs;
  const todaySchedule: BookingSlot[] = stats.today_bookings.map((b) => ({
    id: b.id,
    scheduledAt: b.scheduled_at,
    durationMinutes: b.duration_minutes ?? 60,
    type: b.type,
    status: b.status,
    customerName: b.customer?.full_name ?? null,
    registration: b.vehicle?.registration ?? null,
    bayId: b.bay_id ?? null,
    visit: visits[b.id],
  }));
  const todayBookings = todaySchedule.length;
  const locationBays = stats.bays;
  const businessHoursStart: number = stats.business_hours?.start ?? 8;
  const businessHoursEnd: number = stats.business_hours?.end ?? 18;

  const revByDay = stats.week_revenue_by_day;
  const weekRevenue = Object.values(revByDay).reduce((a, b) => a + Number(b), 0);

  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const dateStr = addDays(monday, i);
    return {
      label: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i],
      revenue: Number(revByDay[dateStr] ?? 0),
      isToday: dateStr === todayStr,
      isFuture: dateStr > todayStr,
    };
  });

  const { overdue, urgent } = classifyAttention(attentionVehicles);

  const priorityGates = {
    invoices: widgets.invoices,
    quotesSend: can("quotes_send"),
    reminders: widgets.reminders,
    revenue: widgets.revenue,
  };
  const priorityItems = buildPriorityItems(
    {
      uninvoicedJobs: stats.uninvoiced_jobs,
      expiringQuotes: stats.expiring_quotes,
      invoicesOpen: stats.invoices_open,
      overdueCount: overdue.length,
      urgentCount: urgent.length,
    },
    priorityGates,
  );

  const h = Number(ukDateTime(now).slice(11, 13));
  const greeting = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const firstName = (ctx.user.fullName ?? "").split(" ")[0] || "there";

  // A few figures, each opening the list behind it. Zero stock or loan cars is
  // nothing to act on, so those only show when there are some.
  const tiles = [
    widgets.revenue && shown("revenue_month") && {
      label: stats.finance ? "Revenue this month" : "Revenue this week",
      value: fmtGBP(stats.finance ? Number(stats.finance.revenue_month) : weekRevenue),
      note: "paid, after refunds",
      href: "/staff/revenue",
    },
    widgets.invoices && shown("unpaid_invoices") && {
      label: "Unpaid invoices",
      value: fmtGBP(openInvoicesValue),
      note: `${stats.invoices_open.sent_count} sent, ${stats.invoices_open.draft_count} not sent yet`,
      href: "/staff/invoices",
    },
    widgets.bookingsOps && shown("open_jobs") && {
      label: "Open jobs",
      value: String(activeJobs),
      note: stats.wip ? `${fmtGBP(Number(stats.wip.total))} of work so far` : "in the workshop",
      href: "/staff/jobs",
    },
    widgets.quotesPending && shown("quotes") && {
      label: "Quotes waiting for a reply",
      value: String(stats.quotes_pending.count),
      note: `${fmtGBP(Number(stats.quotes_pending.total))} in total`,
      href: "/staff/quotes?status=pending",
    },
    deferredOpen > 0 && shown("deferred") && {
      label: "Deferred work",
      value: fmtGBP(deferredOpen),
      note: "advised but not booked yet",
      href: "/staff/deferred",
    },
    widgets.lowStock &&
      shown("low_stock") &&
      stats.low_stock > 0 && {
        label: "Low stock",
        value: String(stats.low_stock),
        note: "products to reorder",
        href: "/staff/products",
      },
    widgets.bookingsOps &&
      shown("courtesy_cars") &&
      stats.courtesy.out_count > 0 && {
        label: "Courtesy cars out",
        value: String(stats.courtesy.out_count),
        note: stats.courtesy.overdue_count > 0 ? `${stats.courtesy.overdue_count} late back` : "none late back",
        alert: stats.courtesy.overdue_count > 0,
        href: "/staff/courtesy-cars",
      },
  ].filter((t) => t !== false);
  // Pad the last row so the bordered grid doesn't show a bare patch.
  const fillers = (4 - (tiles.length % 4)) % 4;

  // The user's own assignments, no permission gate. Mechanics always get the
  // card, so an empty day says so instead of leaving them the garage's figures.
  const myDay = stats.my_day;
  const showMyDay =
    myDay !== null &&
    (ctx.locationRole === "mechanic" ||
      ctx.locationRole === "apprentice" ||
      myDay.bookings.length > 0 ||
      myDay.jobs.length > 0 ||
      myDay.open_entry !== null);

  const showSchedule = widgets.bookingsOps && shown("schedule");
  const showPriority = Object.values(priorityGates).some(Boolean) && shown("priority");
  const showRevenueWeek = widgets.revenue && shown("revenue_week");
  const showAttention = widgets.reminders && shown("attention");
  const showEmptyHint =
    !showMyDay && !showSchedule && !showPriority && !showRevenueWeek && !showAttention && tiles.length === 0;

  // Setup checklist (#506): owners/admins of not-yet-set-up orgs. Dismissal
  // short-circuits inside the loader before any counting.
  let checklist: SetupChecklist | null = null;
  if (ctx.orgRole === "owner" || ctx.orgRole === "admin") {
    checklist = await loadSetupChecklist(admin, ctx);
  }

  // A brand-new garage has nothing else to look at; a working one wants today first.
  const checklistCard = checklist && (
    <div className="mb-5">
      <SetupChecklistCard checklist={checklist} canDismiss />
    </div>
  );
  const inUse = todayBookings > 0 || activeJobs > 0;

  return (
    <div className="text-foreground">
      <KeepFresh loadedAt={now.toISOString()} />
      <div className="mb-6 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="m-0 text-[26px] font-semibold leading-[1.2] tracking-[-0.02em] text-foreground">
            {greeting}, {firstName}
          </h1>
          {widgets.bookingsOps && (
            <p className="mt-1.5 mb-0 text-sm text-muted-foreground pointer-coarse:mt-0 pointer-coarse:-mb-2">
              <Link href="/staff/bookings" className="hover:text-foreground pointer-coarse:inline-block pointer-coarse:py-2">{todayBookings} booked today</Link>
              {" · "}
              <Link href="/staff/jobs" className="hover:text-foreground pointer-coarse:inline-block pointer-coarse:py-2">
                {activeJobs} open job{activeJobs !== 1 ? "s" : ""}
              </Link>
              {widgets.reminders && overdue.length > 0 && (
                <>
                  {" · "}
                  <Link href="/staff/reminders" className="hover:text-foreground pointer-coarse:inline-block pointer-coarse:py-2">
                    {overdueCarsLabel(overdue.length)}
                  </Link>
                </>
              )}
            </p>
          )}
        </div>
        {can("org_settings") && <TileChooser hidden={hiddenTiles} />}
      </div>

      {showEmptyHint && (
        <div className="rounded-md border border-border bg-card px-[22px] py-8 text-center text-sm text-muted-foreground">
          {anyWidgetVisible(widgets)
            ? "Nothing to show here right now."
            : "Nothing to show for your role yet. Ask your manager to change what you can see."}
        </div>
      )}

      {!inUse && checklistCard}

      {showMyDay && myDay && <MyDay data={myDay} visits={visits} now={now} />}

      {showSchedule && (
        <div className="mb-5">
          <BayTimeline
            bookings={todaySchedule}
            bays={locationBays}
            date={now.toISOString()}
            now={now.toISOString()}
            interactive
            workStart={businessHoursStart}
            workEnd={businessHoursEnd}
            headerActions={
              <>
                {locationBays.length === 0 && (
                  <Link href="/staff/bays" className="rounded-[2px] border border-border px-3 py-1.5 text-xs text-muted-foreground no-underline">
                    Set up bays →
                  </Link>
                )}
                <ChipButton variant="primary" href="/staff/bookings/new" className="pointer-coarse:h-11">
                  + New booking
                </ChipButton>
              </>
            }
          />
        </div>
      )}

      {(showPriority || showRevenueWeek) && (
        <div className={`mb-5 grid grid-cols-1 gap-4 ${showPriority && showRevenueWeek ? "md:grid-cols-2" : ""}`}>
          {showPriority && <PriorityActions items={priorityItems} />}
          {showRevenueWeek && (
            <div className="rounded-md border border-border bg-card p-[22px]">
              <h2 className="text-xs uppercase tracking-[0.04em] text-muted-foreground">
                Revenue · this week
              </h2>
              <div className="mt-1 mb-5 text-lg font-semibold text-foreground">
                {fmtGBP(weekRevenue)}
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  paid Mon–Sun
                </span>
              </div>
              <WeeklyChart days={weekDays} />
            </div>
          )}
        </div>
      )}

      {/* One column under 400px, where two would wrap the captions mid-word. */}
      {tiles.length > 0 && (
        <div className="mb-5 grid grid-cols-1 gap-px overflow-hidden rounded-md border border-border bg-border min-[400px]:grid-cols-2 md:grid-cols-4">
          {tiles.map((t) => (
            <KpiTile key={t.href} {...t} />
          ))}
          {Array.from({ length: fillers }, (_, i) => (
            <div key={`filler-${i}`} className="hidden bg-card min-[400px]:block" />
          ))}
        </div>
      )}

      {inUse && checklistCard}

      {showAttention && (
        <AttentionQueue
          vehicles={attentionVehicles}
          overdueCount={overdue.length}
          urgentCount={urgent.length}
        />
      )}
    </div>
  );
}
