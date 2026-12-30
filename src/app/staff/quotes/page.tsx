import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { Pagination } from "@/components/staff/pagination";
import {
  WorkshopBadge,
  ChipButton,
  MicroLabel,
  Plate,
  CountdownBadge,
  dueDays,
  type WorkshopTone,
} from "@/components/staff/workshop";
import { QuoteFilters } from "./quote-filters";
import { RemindButton } from "./remind-button";
import { notFound, redirect } from "next/navigation";
import { canViewQuotes } from "@/lib/staff-access";
import { hasPermission } from "@/lib/permissions";
import { allRows } from "@/lib/all-rows";
import { searchWords } from "@/lib/customer-search";

export const metadata = { title: "Quotes" };

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const SEARCH_LIMIT = 100;

type PersonRef = { id: string; full_name: string | null; email: string | null; phone: string | null } | null;
type VehicleRef = { registration: string | null } | null;

type QuoteRow = {
  id: string;
  quote_type: "job" | "standalone";
  job_id: string | null;
  slug: string | null;
  status: string;
  title: string | null;
  total: number;
  created_at: string;
  sent_at: string | null;
  expires_at: string | null;
  responded_at: string | null;
  viewed_count: number;
  reminder_count: number;
  sent_channels: string[] | null;
  link_token_encrypted: string | null;
  converted_booking_id: string | null;
  // standalone quotes carry these directly; job quotes derive them via the job.
  customer: PersonRef;
  vehicle: VehicleRef;
  job: { id: string; customer: PersonRef; vehicle: VehicleRef } | null;
};

const STATUS_TONE: Record<string, WorkshopTone> = {
  draft: "neutral",
  pending: "amber",
  approved: "green",
  declined: "red",
  expired: "neutral",
  cancelled: "neutral",
  approved_after_close: "purple",
};

const STATUSES = ["draft", "pending", "approved", "declined", "expired", "cancelled"] as const;
/** An approval can also land after the job was closed. */
const APPROVED = ["approved", "approved_after_close"];
const TYPES = ["job", "standalone"] as const;

function fmt(n: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

// A job quote's customer/vehicle live on its parent job; standalone quotes
// carry them directly.
function customerOf(r: QuoteRow): PersonRef {
  return r.quote_type === "job" ? r.job?.customer ?? null : r.customer;
}
function vehicleOf(r: QuoteRow): VehicleRef {
  return r.quote_type === "job" ? r.job?.vehicle ?? null : r.vehicle;
}

const QUOTE_SELECT =
  "id, quote_type, job_id, slug, status, title, total, created_at, sent_at, expires_at, responded_at, viewed_count, reminder_count, sent_channels, link_token_encrypted, converted_booking_id, customer:customers(id, full_name, email, phone), vehicle:vehicles(registration), job:jobs(id, customer:customers(id, full_name, email, phone), vehicle:vehicles(registration))";

const times = (n: number) => (n === 1 ? "once" : `${n} times`);

/** Extra work on a job is already in the workshop, so only other approved quotes need a booking. */
function canBook(r: { quote_type: string; status: string; converted_booking_id: string | null }) {
  return r.quote_type === "standalone" && r.status === "approved" && !r.converted_booking_id;
}

/** Ways a reminder can reach this customer: how the quote went out, or else what we have for them. */
function reminderChannels(r: QuoteRow): ("email" | "sms" | "whatsapp")[] {
  const cust = customerOf(r);
  if (!r.link_token_encrypted) return [];
  const possible = (["email", "sms", "whatsapp"] as const).filter((c) => (c === "email" ? cust?.email : cust?.phone));
  const used = possible.filter((c) => r.sent_channels?.includes(c));
  return used.length ? used : possible.filter((c) => c !== "whatsapp");
}

export default async function QuotesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; type?: string; page?: string }>;
}) {
  const ctx = await requireStaffContext();
  if (!canViewQuotes(ctx)) notFound();
  const admin = createAdminClient();
  const { q, status, type, page: pageParam } = await searchParams;
  const query = q?.trim() ?? "";
  const words = searchWords(query);
  const statusFilter =
    status && STATUSES.includes(status.trim() as (typeof STATUSES)[number]) ? status.trim() : "";
  const typeFilter =
    type && TYPES.includes(type.trim() as (typeof TYPES)[number]) ? type.trim() : "";
  const page = Math.max(1, parseInt(pageParam ?? "1", 10) || 1);

  // Status/type filters apply to every variant of the quotes query. PostgREST
  // filters compose as URL params, so appending them after order/limit is fine
  // — and dodging a generic helper keeps tsc off the deep-instantiation cliff.
  const filterParams: [string, string[]][] = [];
  if (statusFilter) filterParams.push(["status", statusFilter === "approved" ? APPROVED : [statusFilter]]);
  if (typeFilter) filterParams.push(["quote_type", [typeFilter]]);

  let rows: QuoteRow[];
  let totalCount: number | null = null;

  if (words.length) {
    // Server-side search — the old version filtered client-side after
    // .limit(200), so anything older than the newest 200 was unfindable.
    // Direct fields (title/slug) match in one query; customer-name and reg
    // matches resolve ids first, then pull quotes that reference them —
    // including job quotes, whose customer/vehicle live on the parent job.
    const like = `%${words.join("%")}%`;
    let directQ = admin
      .from("quotes")
      .select(QUOTE_SELECT)
      .eq("location_id", ctx.location.id)
      .or(`title.ilike.${like},slug.ilike.${like}`);
    for (const [c, v] of filterParams) directQ = directQ.in(c, v);

    const [directRes, custRes, vehRes] = await Promise.all([
      directQ.order("created_at", { ascending: false }).limit(SEARCH_LIMIT),
      admin
        .from("customers")
        .select("id")
        .eq("organization_id", ctx.organization.id)
        .ilike("full_name", like)
        .limit(50),
      admin
        .from("vehicles")
        .select("id")
        .eq("organization_id", ctx.organization.id)
        .ilike("registration", like)
        .limit(50),
    ]);

    const failed = directRes.error ?? custRes.error ?? vehRes.error;
    if (failed) throw new Error(`Quotes: ${failed.message}`);

    const custIds = (custRes.data ?? []).map((c) => c.id);
    const vehIds = (vehRes.data ?? []).map((v) => v.id);
    const refClauses = [
      custIds.length ? `customer_id.in.(${custIds.join(",")})` : null,
      vehIds.length ? `vehicle_id.in.(${vehIds.join(",")})` : null,
    ].filter(Boolean) as string[];

    let related: QuoteRow[] = [];
    if (refClauses.length > 0) {
      // Standalone quotes reference the customer/vehicle directly.
      let standaloneQ = admin
        .from("quotes")
        .select(QUOTE_SELECT)
        .eq("location_id", ctx.location.id)
        .or(refClauses.join(","));
      for (const [c, v] of filterParams) standaloneQ = standaloneQ.in(c, v);

      const [standaloneRes, jobsRes] = await Promise.all([
        standaloneQ.order("created_at", { ascending: false }).limit(SEARCH_LIMIT),
        // Job quotes reference them via their parent job.
        admin
          .from("jobs")
          .select("id")
          .eq("location_id", ctx.location.id)
          .or(refClauses.join(","))
          .limit(SEARCH_LIMIT),
      ]);
      const relatedFailed = standaloneRes.error ?? jobsRes.error;
      if (relatedFailed) throw new Error(`Quotes: ${relatedFailed.message}`);
      related = (standaloneRes.data ?? []) as unknown as QuoteRow[];

      const jobIds = (jobsRes.data ?? []).map((j) => j.id);
      if (jobIds.length > 0) {
        let jobQuotesQ = admin
          .from("quotes")
          .select(QUOTE_SELECT)
          .eq("location_id", ctx.location.id)
          .in("job_id", jobIds);
        for (const [c, v] of filterParams) jobQuotesQ = jobQuotesQ.in(c, v);
        const { data: jobQuotes, error } = await jobQuotesQ
          .order("created_at", { ascending: false })
          .limit(SEARCH_LIMIT);
        if (error) throw new Error(`Quotes: ${error.message}`);
        related = related.concat((jobQuotes ?? []) as unknown as QuoteRow[]);
      }
    }

    const seen = new Set<string>();
    rows = [...((directRes.data ?? []) as unknown as QuoteRow[]), ...related]
      .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, SEARCH_LIMIT);
  } else {
    // Paginated default list.
    const from = (page - 1) * PAGE_SIZE;
    let listQ = admin
      .from("quotes")
      .select(QUOTE_SELECT, { count: "exact" })
      .eq("location_id", ctx.location.id);
    for (const [c, v] of filterParams) listQ = listQ.in(c, v);
    const res = await listQ
      .order("created_at", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    // Past the last page, for example after a quote was deleted.
    if (page > 1 && (res.error?.code === "PGRST103" || res.data?.length === 0)) redirect("/staff/quotes");
    if (res.error) throw new Error(`Quotes: ${res.error.message}`);
    rows = (res.data ?? []) as unknown as QuoteRow[];
    totalCount = res.count;
  }

  // Pipeline cells — computed from a dedicated narrow query over the whole
  // branch, ALWAYS visible (filtered, searching, paginated) because the cells
  // ARE the status filter (UX review F11).
  const statRows = await allRows<{
    quote_type: string;
    status: string;
    total: number | null;
    expires_at: string | null;
    converted_booking_id: string | null;
  }>((a, b) =>
    admin
      .from("quotes")
      .select("quote_type, status, total, expires_at, converted_booking_id")
      .eq("location_id", ctx.location.id)
      .order("id")
      .range(a, b),
  );
  const stats = {
    all: 0,
    draft: 0,
    pending: 0,
    approved: 0,
    declined: 0,
    expired: 0,
    cancelled: 0,
    pendingValue: 0,
    approvedValue: 0,
    expiringSoon: 0, // pending, expires within 3 days
    approvedUnbooked: 0,
  };
  for (const r of statRows) {
    stats.all += 1;
    if (r.status === "draft") stats.draft += 1;
    else if (r.status === "pending") {
      stats.pending += 1;
      stats.pendingValue += Number(r.total ?? 0);
      const d = dueDays(r.expires_at);
      if (d !== null && d <= 3) stats.expiringSoon += 1;
    } else if (APPROVED.includes(r.status)) {
      stats.approved += 1;
      stats.approvedValue += Number(r.total ?? 0);
      if (canBook(r)) stats.approvedUnbooked += 1;
    } else if (r.status === "expired" || r.status === "declined" || r.status === "cancelled") stats[r.status] += 1;
  }

  // Preserve active filters across pagination links.
  const pageParams = new URLSearchParams();
  if (statusFilter) pageParams.set("status", statusFilter);
  if (typeFilter) pageParams.set("type", typeFilter);

  const canSend = hasPermission(ctx, "quotes_send");

  // Pipeline cell definitions — each cell is a status-filter link (F11).
  const cellHref = (s: string) => {
    const sp2 = new URLSearchParams();
    if (s) sp2.set("status", s);
    if (typeFilter) sp2.set("type", typeFilter);
    if (query) sp2.set("q", query);
    const qs = sp2.toString();
    return qs ? `/staff/quotes?${qs}` : "/staff/quotes";
  };
  const CELL_TONE: Record<string, { text: string; bg: string; bar: string }> = {
    "": { text: "text-ws-text", bg: "bg-ws-hover", bar: "var(--color-ws-text)" },
    draft: { text: "text-ws-text-2", bg: "bg-ws-hover", bar: "var(--color-ws-text-2)" },
    pending: { text: "text-ws-amber", bg: "bg-ws-amber-bg", bar: "var(--color-ws-amber)" },
    approved: { text: "text-ws-green", bg: "bg-ws-green-bg", bar: "var(--color-ws-green)" },
    declined: { text: "text-ws-red", bg: "bg-ws-red-bg", bar: "var(--color-ws-red)" },
    expired: { text: "text-ws-text-2", bg: "bg-ws-hover", bar: "var(--color-ws-text-2)" },
    cancelled: { text: "text-ws-text-2", bg: "bg-ws-hover", bar: "var(--color-ws-text-2)" },
  };
  const cells: { status: string; label: string; value: string; amount?: number; sub?: { text: string; cls: string } }[] = [
    { status: "", label: "All", value: String(stats.all) },
    { status: "draft", label: "Draft", value: String(stats.draft) },
    {
      status: "pending",
      label: "Pending",
      value: String(stats.pending),
      amount: stats.pendingValue,
      sub: stats.expiringSoon > 0 ? { text: `${stats.expiringSoon} end${stats.expiringSoon === 1 ? "s" : ""} within 3 days`, cls: "text-ws-red" } : undefined,
    },
    {
      status: "approved",
      label: "Approved",
      value: String(stats.approved),
      amount: stats.approvedValue,
      sub: stats.approvedUnbooked > 0 ? { text: `${stats.approvedUnbooked} not yet booked`, cls: "text-ws-text-3" } : undefined,
    },
    { status: "declined", label: "Declined", value: String(stats.declined) },
    { status: "expired", label: "Expired", value: String(stats.expired) },
    { status: "cancelled", label: "Cancelled", value: String(stats.cancelled) },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* Header states the job to be done (§1f). One amber primary. */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <MicroLabel>Quotes · {ctx.organization.name}</MicroLabel>
          <h1 className="mt-1 text-[22px] font-semibold tracking-[-0.01em] text-ws-text">
            {stats.pending > 0
              ? `${fmt(stats.pendingValue)} waiting on customers`
              : "Quotes"}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <QuoteFilters initialQ={query} initialType={typeFilter ?? ""} />
          <ChipButton variant="primary" href="/staff/quotes/new">
            + New quote
          </ChipButton>
        </div>
      </div>

      {/* Pipeline row = the status filter. Always visible. */}
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[6px] border border-ws-border bg-ws-border sm:grid-cols-4 lg:grid-cols-7">
        {cells.map((c) => {
          const active = (statusFilter || "") === c.status;
          const tone = CELL_TONE[c.status];
          return (
            <Link
              key={c.status || "all"}
              href={cellHref(c.status)}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col gap-1 px-3.5 py-3 no-underline transition-colors max-lg:first:col-span-2 ${
                active ? tone.bg : "bg-ws-card hover:bg-ws-hover"
              }`}
              style={active ? { boxShadow: `inset 0 -2px 0 ${tone.bar}` } : undefined}
            >
              <span className={`text-xs font-semibold uppercase tracking-[0.04em] ${active ? tone.text : "text-ws-text-3"}`}>
                {c.label}
              </span>
              <span className={`text-[18px] font-semibold leading-none ${active ? tone.text : "text-ws-text"}`}>
                {c.value}
              </span>
              {!!c.amount && <span className="text-xs tabular-nums text-ws-text-2">{fmt(c.amount)}</span>}
              {c.sub && <span className={`text-xs ${c.sub.cls}`}>{c.sub.text}</span>}
            </Link>
          );
        })}
      </div>

      {words.length > 0 && rows.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {rows.length} result{rows.length !== 1 ? "s" : ""} for &ldquo;{query}&rdquo;
          {rows.length >= SEARCH_LIMIT ? " (the newest matches; type more to narrow it down)" : ""}
        </p>
      )}

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-ws-border p-8 text-center">
          <p className="text-xs text-ws-text-3">
            {query || statusFilter || typeFilter ? "No quotes match" : "No quotes yet"}
          </p>
          {!query && !statusFilter && !typeFilter && (
            <p className="mt-2 text-sm text-muted-foreground">Send your first with &lsquo;+ New quote&rsquo;.</p>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-ws-border overflow-x-auto">
          {/* 8 columns → 6 (§1f): type + reg fold into QUOTE, sent/views
              compress into the EXPIRES activity sub-line, ACTION chases money. */}
          <table className="phone-cards w-full text-sm">
            <thead className="text-left">
              <tr className="border-b border-ws-border">
                {["Quote", "Customer", "Total", "Status", "Expires", "Action"].map((h, i) => (
                  <th
                    key={h}
                    className={`px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 ${
                      i === 2 || i === 5 ? "text-right" : ""
                    }`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const cust = customerOf(r);
                const veh = vehicleOf(r);
                const isJob = r.quote_type === "job";
                const isPending = r.status === "pending";
                const channels = isPending && canSend ? reminderChannels(r) : [];
                return (
                  <tr key={r.id} className="border-t border-ws-border hover:bg-ws-hover/50">
                    <td className="px-4 py-2.5">
                      <Link href={`/staff/quotes/${r.id}`} className="text-sm font-semibold text-ws-text no-underline hover:underline">
                        {r.title || "(no title)"}
                      </Link>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        {veh?.registration && <Plate reg={veh.registration} />}
                        {isJob && <WorkshopBadge tone="purple">Extra work</WorkshopBadge>}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      {cust?.id ? (
                        <Link href={`/staff/customers/${cust.id}`} className="text-ws-text no-underline hover:underline">
                          {cust.full_name ?? "—"}
                        </Link>
                      ) : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right text-sm font-semibold tabular-nums text-ws-text max-sm:order-1">
                      {fmt(Number(r.total ?? 0))}
                    </td>
                    <td className="px-4 py-2.5">
                      <WorkshopBadge tone={STATUS_TONE[r.status] ?? "neutral"}>
                        {r.status.replace(/_/g, " ")}
                      </WorkshopBadge>
                    </td>
                    <td className="px-4 py-2.5">
                      <CountdownBadge expiresAt={isPending ? r.expires_at : null} />
                      <div className="mt-1 text-xs text-ws-text-3">
                        {r.viewed_count > 0 ? `viewed ${times(r.viewed_count)}` : r.sent_at ? "never viewed" : "not sent"}
                        {r.reminder_count > 0 ? ` · reminded ${times(r.reminder_count)}` : ""}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right max-sm:ml-auto">
                      {channels.length > 0 ? (
                        <RemindButton
                          quoteId={r.id}
                          name={cust?.full_name ?? "the customer"}
                          title={r.title}
                          channels={channels}
                        />
                      ) : canBook(r) ? (
                        <Link
                          href={`/staff/quotes/${r.id}`}
                          className="inline-block whitespace-nowrap rounded-[2px] border border-ws-green-border bg-ws-green-bg px-2 py-[3px] text-xs font-semibold uppercase tracking-[0.04em] text-ws-green no-underline transition-colors hover:bg-ws-green-border"
                        >
                          Book job
                        </Link>
                      ) : (
                        <Link
                          href={`/staff/quotes/${r.id}`}
                          className="text-xs font-medium text-ws-text-2 underline decoration-ws-border-2 underline-offset-4 transition-colors hover:text-ws-text"
                        >
                          View
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {words.length === 0 && totalCount !== null && totalCount > PAGE_SIZE && (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          totalCount={totalCount}
          basePath="/staff/quotes"
          extraParams={pageParams.toString()}
        />
      )}
    </div>
  );
}
