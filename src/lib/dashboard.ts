// Pure logic + shared types for the staff dashboard (src/app/staff/(dashboard)/page.tsx).
// Extracted from the page so it can be unit-tested; rendering stays in
// src/components/staff/dashboard/*.

import type { PermissionKey } from "@/app/staff/staff-members/constants";

export type OrgRole = "owner" | "admin" | "accountant" | null;

export type AttentionVehicle = {
  id: string;
  registration: string;
  make: string | null;
  model: string | null;
  mot_expiry: string | null;
  service_due: string | null;
  customer: { id: string; full_name: string | null } | null;
  /** When it's booked in for that work. */
  booked?: { mot: string | null; service: string | null };
};

export type BookingSlot = {
  id: string;
  scheduledAt: string;
  durationMinutes: number;
  type: string;
  status: string;
  customerName: string | null;
  registration: string | null;
  bayId: string | null;
  /** A mechanic goes to the car: no bay, and the drive on top of the duration, each way. */
  visit?: { address: string; travelMinutes: number } | null;
};

export type BayRow = { id: string; name: string; description: string | null };

// Shape of the dashboard_stats RPC payload (one round-trip replacing the
// previous 15 parallel queries). Series semantics documented in the migration.
export type DashboardStats = {
  total_customers: number;
  total_vehicles: number;
  reminders_month: number;
  active_jobs: number;
  uninvoiced_jobs: number;
  invoices_open: { draft_count: number; draft_total: number; sent_count: number; sent_total: number };
  expiring_quotes: { count: number; total: number };
  attention_vehicles: AttentionVehicle[];
  today_bookings: {
    id: string;
    scheduled_at: string;
    duration_minutes: number | null;
    type: string;
    status: string;
    bay_id: string | null;
    customer: { id: string; full_name: string | null } | null;
    vehicle: { registration: string } | null;
  }[];
  bays: BayRow[];
  business_hours: { start: number | null; end: number | null } | null;
  week_revenue_by_day: Record<string, number>;
  customers_added_per_week: number[];
  vehicles_added_per_week: number[];
  reminders_per_day: number[];
};

// dashboard_stats_v2 additions. The gated sections (wip / finance /
// week_worked / my_day) come back null when the call excludes them; render code
// must treat null as "absent", never crash.
export type DashboardStatsV2 = DashboardStats & {
  quotes_pending: { count: number; total: number };
  courtesy: { out_count: number; overdue_count: number };
  low_stock: number;
  no_show_today: number;
  wip: { job_count: number; total: number } | null;
  finance: { revenue_month: number } | null;
  week_worked: { minutes: number; techs: number } | null;
  my_day: {
    bookings: {
      id: string;
      scheduled_at: string;
      duration_minutes: number | null;
      type: string;
      status: string;
      registration: string | null;
      customer_name: string | null;
      bay_id: string | null;
    }[];
    jobs: {
      id: string;
      description: string | null;
      status: string;
      registration: string | null;
      customer_name: string | null;
    }[];
    open_entry: {
      job_id: string;
      status: string;
      active_minutes: number;
      segment_started_at: string | null;
      job_description: string | null;
      registration: string | null;
    } | null;
  } | null;
};

// ---------------------------------------------------------------------------
// Role-aware widget visibility
// ---------------------------------------------------------------------------

// hasPermission() returns false for accountants on every key (they carry no
// location permissions), yet they are org-wide finance readers. Mirror the
// ACCOUNTANT_ITEMS nav allow-list for the finance widgets only.
export const ACCOUNTANT_FINANCE_KEYS: ReadonlySet<PermissionKey> = new Set([
  "revenue",
  "invoices",
  "reports",
] satisfies PermissionKey[]);

export function canFinance(
  orgRole: OrgRole,
  hasPerm: (key: PermissionKey) => boolean,
  key: PermissionKey,
): boolean {
  return orgRole === "accountant" ? ACCOUNTANT_FINANCE_KEYS.has(key) : hasPerm(key);
}

export type DashboardWidgets = {
  /** Today's schedule, open-jobs tile, courtesy tile. */
  bookingsOps: boolean;
  /** Quotes-awaiting-approval tile. */
  quotesPending: boolean;
  /** Low-stock tile. */
  lowStock: boolean;
  /** Attention queue, header overdue copy. */
  reminders: boolean;
  /** Revenue tile, weekly chart, deferred-work tile. */
  revenue: boolean;
  /** Open-invoices tile. */
  invoices: boolean;
  /** This month's revenue instead of this week's (any org role). */
  ownerRow: boolean;
};

export function dashboardWidgets(
  orgRole: OrgRole,
  hasPerm: (key: PermissionKey) => boolean,
): DashboardWidgets {
  return {
    bookingsOps: hasPerm("bookings"),
    quotesPending: hasPerm("quotes_approve_view"),
    lowStock: hasPerm("products"),
    reminders: hasPerm("reminders"),
    revenue: canFinance(orgRole, hasPerm, "revenue"),
    invoices: canFinance(orgRole, hasPerm, "invoices"),
    ownerRow: orgRole !== null,
  };
}

export function anyWidgetVisible(w: DashboardWidgets): boolean {
  return Object.values(w).some(Boolean);
}

/** The tiles a garage can take off its dashboard, in page order. Keys are stored in organizations.dashboard_hidden_tiles. */
export const DASHBOARD_TILES = [
  { key: "schedule", label: "Day schedule" },
  { key: "priority", label: "Where to focus now" },
  { key: "revenue_week", label: "Revenue this week" },
  { key: "revenue_month", label: "Revenue this month" },
  { key: "unpaid_invoices", label: "Unpaid invoices" },
  { key: "open_jobs", label: "Open jobs" },
  { key: "quotes", label: "Quotes waiting for a reply" },
  { key: "deferred", label: "Deferred work", note: "Only appears when there is some" },
  { key: "low_stock", label: "Low stock", note: "Only appears when something needs reordering" },
  { key: "courtesy_cars", label: "Courtesy cars out", note: "Only appears when one is out" },
  { key: "attention", label: "Attention queue", note: "Cars due an MOT or service" },
] as const;

export type DashboardTileKey = (typeof DASHBOARD_TILES)[number]["key"];

export function dueDays(d: string, nowMs: number = Date.now()): number {
  return Math.ceil((new Date(d).getTime() - nowMs) / (1000 * 60 * 60 * 24));
}

/** "40 days ago" / "today" / "in 5 days": how far off a due date is. */
export function dueLabel(days: number | null): string {
  if (days === null) return "—";
  if (days === 0) return "today";
  const n = `${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"}`;
  return days < 0 ? `${n} ago` : `in ${n}`;
}

export function fmtGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    maximumFractionDigits: 0,
  }).format(n);
}

/** Days until each is due. Null when there's no date, or it's already booked in for it. */
export function daysToArrange(v: AttentionVehicle, nowMs: number = Date.now()): { mot: number | null; service: number | null } {
  return {
    mot: v.mot_expiry && !v.booked?.mot ? dueDays(v.mot_expiry, nowMs) : null,
    service: v.service_due && !v.booked?.service ? dueDays(v.service_due, nowMs) : null,
  };
}

// Overdue = MOT or service past due and not booked in; urgent = due within 14 days and not
// already overdue. Mutually exclusive; remaining attention vehicles are
// "upcoming" (due within the RPC's 60-day window).
export function classifyAttention(
  vehicles: AttentionVehicle[],
  nowMs: number = Date.now(),
): { overdue: AttentionVehicle[]; urgent: AttentionVehicle[] } {
  const overdue = vehicles.filter((v) => {
    const { mot: m, service: s } = daysToArrange(v, nowMs);
    return (m !== null && m < 0) || (s !== null && s < 0);
  });
  const urgent = vehicles.filter((v) => {
    const { mot: m, service: s } = daysToArrange(v, nowMs);
    return (
      !overdue.includes(v) &&
      ((m !== null && m >= 0 && m <= 14) || (s !== null && s >= 0 && s <= 14))
    );
  });
  return { overdue, urgent };
}

/** Soonest due (or longest overdue) first, whichever of MOT and service that is. Booked-in cars last. */
export function mostUrgentFirst(vehicles: AttentionVehicle[], nowMs: number = Date.now()): AttentionVehicle[] {
  const soonest = (v: AttentionVehicle) => {
    const { mot, service } = daysToArrange(v, nowMs);
    return Math.min(mot ?? Infinity, service ?? Infinity);
  };
  // Not a subtraction: two booked-in cars would give Infinity - Infinity.
  return vehicles
    .map((v) => ({ v, days: soonest(v) }))
    .sort((a, b) => (a.days === b.days ? 0 : a.days < b.days ? -1 : 1))
    .map(({ v }) => v);
}

export const overdueCarsLabel = (n: number) =>
  `${n} customer${n === 1 ? "'s car" : "s' cars"} overdue for an MOT or service`;

export type PriorityItem = {
  n: string;
  title: string;
  body: string;
  impact: string;
  urgency: string;
  href: string;
};

// Which priority actions this user may see; each maps to the permission of
// the page the action links to (invoices → canFinance('invoices'), quotesSend
// → quotes_send, reminders → reminders; revenue only picks the fallback href).
export type PriorityGates = {
  invoices: boolean;
  quotesSend: boolean;
  reminders: boolean;
  revenue: boolean;
};

export const ALL_PRIORITY_GATES: PriorityGates = {
  invoices: true,
  quotesSend: true,
  reminders: true,
  revenue: true,
};

export function buildPriorityItems(
  input: {
    uninvoicedJobs: number;
    expiringQuotes: { count: number; total: number };
    invoicesOpen: { draft_count: number; draft_total: number; sent_count: number; sent_total: number };
    overdueCount: number;
    urgentCount: number;
  },
  gates: PriorityGates = ALL_PRIORITY_GATES,
): PriorityItem[] {
  const { uninvoicedJobs, expiringQuotes, invoicesOpen, overdueCount, urgentCount } = input;
  const items: PriorityItem[] = [];
  const cars = (n: number) => `${n} car${n !== 1 ? "s" : ""}`;

  if (gates.invoices && uninvoicedJobs > 0) {
    items.push({
      n: String(items.length + 1).padStart(2, "0"),
      title: `Invoice ${uninvoicedJobs} finished job${uninvoicedJobs !== 1 ? "s" : ""}`,
      body: "Work is done but nothing has been billed yet.",
      impact: "unbilled work",
      urgency: "now",
      href: "/staff/jobs",
    });
  }
  if (gates.quotesSend && expiringQuotes.count > 0) {
    items.push({
      n: String(items.length + 1).padStart(2, "0"),
      title: `${expiringQuotes.count} quote${expiringQuotes.count !== 1 ? "s" : ""} expiring within 3 days`,
      body: "Customer hasn't responded. A nudge now beats a re-quote later.",
      impact: fmtGBP(Number(expiringQuotes.total)),
      urgency: "now",
      href: "/staff/quotes",
    });
  }
  if (gates.reminders && overdueCount > 0) {
    items.push({
      n: String(items.length + 1).padStart(2, "0"),
      title: overdueCarsLabel(overdueCount),
      body: "Send them a reminder to book in.",
      impact: cars(overdueCount),
      urgency: "now",
      href: "/staff/reminders",
    });
  }
  // Draft invoices were lumped in with sent ones under "chase unpaid" — but a
  // draft has never reached the customer; the action is "send it", not "chase it".
  if (gates.invoices && invoicesOpen.draft_count > 0) {
    const value = Number(invoicesOpen.draft_total);
    items.push({
      n: String(items.length + 1).padStart(2, "0"),
      title: `Send ${invoicesOpen.draft_count} draft invoice${invoicesOpen.draft_count !== 1 ? "s" : ""}`,
      body: `Drafted but never sent — the customer can't pay what they haven't seen.`,
      impact: fmtGBP(value),
      urgency: "today",
      href: "/staff/invoices",
    });
  }
  if (gates.invoices && invoicesOpen.sent_count > 0) {
    const value = Number(invoicesOpen.sent_total);
    items.push({
      n: String(items.length + 1).padStart(2, "0"),
      title: `Chase ${invoicesOpen.sent_count} unpaid invoice${invoicesOpen.sent_count !== 1 ? "s" : ""}`,
      body: `Total outstanding: ${fmtGBP(value)}. Send friendly chasers.`,
      impact: fmtGBP(value),
      urgency: "today",
      href: "/staff/invoices",
    });
  }
  if (gates.reminders && urgentCount > 0) {
    items.push({
      n: String(items.length + 1).padStart(2, "0"),
      title: `Book ${urgentCount} vehicle${urgentCount !== 1 ? "s" : ""} due within 14 days`,
      body: "Contact before they book elsewhere.",
      impact: cars(urgentCount),
      urgency: "this week",
      href: "/staff/reminders",
    });
  }
  if (items.length === 0) {
    items.push({
      n: "01",
      title: "All caught up",
      body: gates.revenue
        ? "No urgent actions today. A good time to look over your revenue."
        : "No urgent actions today.",
      impact: "—",
      urgency: "today",
      href: gates.revenue ? "/staff/revenue" : "/staff/bookings",
    });
  }
  return items;
}
