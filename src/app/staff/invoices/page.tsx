import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { outstandingOf, PAID_STATUSES } from "@/lib/allocation";
import { searchWords } from "@/lib/customer-search";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/staff/page-header";
import { InvoiceSearch } from "./invoice-search";
import { RunMonthEnd } from "./run-month-end";
import { FinanceScopeToggle } from "@/components/staff/finance-scope-toggle";
import { Pagination } from "@/components/staff/pagination";
import { Segmented, WorkshopBadge, type WorkshopTone } from "@/components/staff/workshop";
import { DemoChip } from "@/components/staff/demo-chip";
import { notFound, redirect } from "next/navigation";
import { canViewInvoices } from "@/lib/staff-access";

export const metadata = { title: "Invoices" };

export const dynamic = "force-dynamic";

type InvoiceRow = {
  id: string;
  invoice_number: string;
  status: string;
  total: number;
  amount_paid: number;
  issued_at: string;
  due_at: string;
  paid_at: string | null;
  is_demo: boolean;
  location_id: string;
  customer: { id: string; full_name: string | null } | null;
};

const PAGE_SIZE = 50;
const SELECT =
  "id, invoice_number, status, total, amount_paid, issued_at, due_at, paid_at, is_demo, location_id, customer:customers(id, full_name)";

const FILTERS = [
  { value: "", label: "All" },
  { value: "unpaid", label: "Unpaid" },
  { value: "overdue", label: "Overdue" },
  { value: "draft", label: "Draft" },
  { value: "paid", label: "Paid" },
];

const STATUS_TONE: Record<string, WorkshopTone> = {
  draft: "neutral",
  sent: "blue",
  paid: "green",
  overdue: "red",
  part_refunded: "amber",
  refunded: "purple",
};

function fmt(n: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

function InvoiceStatus({ status }: { status: string }) {
  return (
    <WorkshopBadge tone={STATUS_TONE[status] ?? "neutral"} className="shrink-0">
      {status.replace(/_/g, " ")}
    </WorkshopBadge>
  );
}

/** Under the total of a part-paid invoice. */
function StillToPay({ inv }: { inv: InvoiceRow }) {
  if (inv.status !== "sent" || !(Number(inv.amount_paid) > 0)) return null;
  return <span className="block whitespace-nowrap text-xs font-normal text-ws-amber">{fmt(outstandingOf(inv))} to pay</span>;
}

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; scope?: string; status?: string; page?: string }>;
}) {
  const ctx = await requireStaffContext();
  if (!canViewInvoices(ctx)) notFound();
  const admin = createAdminClient();
  const { q, scope, status: statusParam, page: pageParam } = await searchParams;
  const query = q?.trim() ?? "";
  const words = searchWords(query);
  const status = FILTERS.find((f) => f.value === statusParam)?.value ?? "";
  const page = Math.max(1, parseInt(pageParam ?? "1", 10) || 1);

  // Org finance roles default to all-locations; ?scope=<locationId> drops to a
  // specific branch. Location-only staff stay scoped to their branch.
  const accessibleIds = new Set(ctx.accessibleLocations.map((l) => l.id));
  const selectedBranch = !!ctx.orgRole && scope && scope !== "all" && accessibleIds.has(scope) ? scope : null;
  const orgWide = !!ctx.orgRole && !selectedBranch;
  const branchId = selectedBranch ?? ctx.location.id;
  const scopeColumn = orgWide ? "organization_id" : "location_id";
  const scopeValue = orgWide ? ctx.organization.id : branchId;
  const branchName = ctx.accessibleLocations.find((l) => l.id === branchId)?.name ?? ctx.location.name;

  const now = new Date();
  // The second copy of the customer is only there to search its name.
  let list = admin
    .from("invoices")
    .select(words.length ? `${SELECT}, match:customers(id)` : SELECT, { count: "exact" })
    .eq(scopeColumn, scopeValue);
  if (words.length) {
    const like = `%${words.join("%")}%`;
    list = list.ilike("match.full_name", like).or(`invoice_number.ilike.${like},match.not.is.null`);
  }
  if (status === "unpaid" || status === "overdue") list = list.eq("status", "sent");
  if (status === "overdue") list = list.lt("due_at", now.toISOString());
  if (status === "draft") list = list.eq("status", "draft");
  if (status === "paid") list = list.in("status", PAID_STATUSES);

  const paramsFor = (s: string) => {
    const sp = new URLSearchParams();
    if (query) sp.set("q", query);
    if (selectedBranch) sp.set("scope", selectedBranch);
    if (s) sp.set("status", s);
    return sp.toString();
  };
  const hrefFor = (s: string) => `/staff/invoices${paramsFor(s) ? `?${paramsFor(s)}` : ""}`;

  const from = (page - 1) * PAGE_SIZE;
  const [listRes, statsRes] = await Promise.all([
    list.order("created_at", { ascending: false }).order("id").range(from, from + PAGE_SIZE - 1),
    (orgWide
      ? admin.rpc("revenue_stats_org", { p_organization_id: ctx.organization.id })
      : admin.rpc("revenue_stats", { p_location_id: branchId })
    ).single(),
  ]);
  // Past the last page, for example after picking another branch from page 3.
  if (page > 1 && (listRes.error?.code === "PGRST103" || listRes.data?.length === 0)) redirect(hrefFor(status));
  const failed = listRes.error ?? statsRes.error;
  if (failed) throw new Error(`Invoices: ${failed.message}`);

  const stats = statsRes.data as { outstanding: number; overdue: number; total_paid: number };
  const rows = ((listRes.data ?? []) as unknown as InvoiceRow[]).map((inv) => ({
    ...inv,
    computedStatus: inv.status === "sent" && new Date(inv.due_at) < now ? "overdue" : inv.status,
  }));
  const count = listRes.count ?? 0;
  const branches = new Map(ctx.accessibleLocations.map((l) => [l.id, l.name]));
  const showBranch = orgWide && branches.size > 1;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title="Invoices"
          description={orgWide ? "All invoices across all branches." : `All invoices raised at ${branchName}.`}
        />
        <RunMonthEnd branchName={ctx.location.name} />
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Link href={hrefFor("unpaid")} className="rounded-lg border p-4 transition-colors hover:bg-muted/40">
          <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Outstanding</p>
          <p className="text-2xl font-bold text-ws-amber">{fmt(Number(stats.outstanding))}</p>
        </Link>
        <Link href={hrefFor("overdue")} className="rounded-lg border p-4 transition-colors hover:bg-muted/40">
          <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Overdue</p>
          <p className={`text-2xl font-bold ${Number(stats.overdue) > 0 ? "text-ws-red" : ""}`}>{fmt(Number(stats.overdue))}</p>
        </Link>
        <Link href={hrefFor("paid")} className="rounded-lg border p-4 transition-colors hover:bg-muted/40">
          <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Received</p>
          <p className="text-2xl font-bold text-ws-green">{fmt(Number(stats.total_paid))}</p>
          <p className="text-xs text-muted-foreground">Paid invoices, after refunds</p>
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <InvoiceSearch initialQ={query} />
        <Segmented items={FILTERS.map((f) => ({ ...f, href: hrefFor(f.value) }))} value={status} />
        {ctx.orgRole && ctx.accessibleLocations.length > 1 && (
          <FinanceScopeToggle locations={ctx.accessibleLocations} />
        )}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center">
          <p className="text-xs text-ws-text-3">
            {query || status ? "No invoices match" : "No invoices yet"}
          </p>
          {!query && !status && (
            <p className="mt-2 text-sm text-muted-foreground">
              Complete a job and create an invoice from the job card.
            </p>
          )}
        </div>
      ) : (
        <div className="sm:overflow-x-auto sm:rounded-lg sm:border">
          {query && (
            <div className="pb-2 text-xs text-muted-foreground sm:border-b sm:bg-muted/30 sm:px-4 sm:py-2">
              {count} result{count !== 1 ? "s" : ""} for &ldquo;{query}&rdquo;
            </div>
          )}

          {/* Phone: one card per invoice, so the total and status are always on screen */}
          <ul className="flex flex-col gap-2 sm:hidden">
            {rows.map((inv) => (
              <li key={inv.id}>
                <Link
                  href={`/staff/invoices/${inv.id}`}
                  className="flex flex-col gap-1 rounded-lg border bg-card p-3 text-sm transition-colors active:bg-muted/40"
                >
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0 truncate font-medium">{inv.customer?.full_name ?? "Unknown"}</span>
                    <span className="shrink-0 text-right font-semibold tabular-nums">
                      {fmt(inv.total)}
                      <StillToPay inv={inv} />
                    </span>
                  </span>
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0 text-xs text-muted-foreground">
                      <span className="font-mono">{inv.invoice_number}</span> {inv.is_demo && <DemoChip />}
                      <span className="block">Due {new Date(inv.due_at).toLocaleDateString("en-GB")}</span>
                      {showBranch && <span className="block">{branches.get(inv.location_id)}</span>}
                    </span>
                    <InvoiceStatus status={inv.computedStatus} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          <table className="hidden w-full text-sm sm:table">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Number</th>
                <th className="px-3 py-2 font-medium">Customer</th>
                {showBranch && <th className="px-3 py-2 font-medium">Branch</th>}
                <th className="px-3 py-2 font-medium">Issued</th>
                <th className="px-3 py-2 font-medium">Due</th>
                <th className="px-3 py-2 font-medium text-right">Total</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((inv) => (
                <tr key={inv.id} className="border-t">
                  <td className="whitespace-nowrap px-3 py-2 font-mono">
                    {inv.invoice_number} {inv.is_demo && <DemoChip />}
                  </td>
                  <td className="px-3 py-2">
                    {inv.customer ? (
                      <Link href={`/staff/customers/${inv.customer.id}`} className="underline">
                        {inv.customer.full_name ?? "Unknown"}
                      </Link>
                    ) : "—"}
                  </td>
                  {showBranch && (
                    <td className="px-3 py-2 text-muted-foreground">{branches.get(inv.location_id)}</td>
                  )}
                  <td className="px-3 py-2 text-muted-foreground">
                    {new Date(inv.issued_at).toLocaleDateString("en-GB")}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {new Date(inv.due_at).toLocaleDateString("en-GB")}
                  </td>
                  <td className="px-3 py-2 text-right font-medium tabular-nums">
                    {fmt(inv.total)}
                    <StillToPay inv={inv} />
                  </td>
                  <td className="px-3 py-2">
                    <InvoiceStatus status={inv.computedStatus} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Link href={`/staff/invoices/${inv.id}`} className="underline text-sm">
                      View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {count > PAGE_SIZE && (
        <Pagination page={page} pageSize={PAGE_SIZE} totalCount={count} basePath="/staff/invoices" extraParams={paramsFor(status)} />
      )}
    </div>
  );
}
