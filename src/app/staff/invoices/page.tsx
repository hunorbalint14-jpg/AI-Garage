import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { outstandingOf } from "@/lib/allocation";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/staff/page-header";
import { InvoiceSearch } from "./invoice-search";
import { RunMonthEnd } from "./run-month-end";
import { FinanceScopeToggle } from "@/components/staff/finance-scope-toggle";
import { WorkshopBadge, type WorkshopTone } from "@/components/staff/workshop";
import { DemoChip } from "@/components/staff/demo-chip";
import { notFound } from "next/navigation";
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
  customer: { id: string; full_name: string | null } | null;
};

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

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; scope?: string }>;
}) {
  const ctx = await requireStaffContext();
  if (!canViewInvoices(ctx)) notFound();
  const admin = createAdminClient();
  const { q, scope } = await searchParams;
  const query = q?.trim() ?? "";

  // Org finance roles default to all-locations; ?scope=<locationId> drops to a
  // specific branch. Location-only staff stay scoped to their branch.
  const accessibleIds = new Set(ctx.accessibleLocations.map((l) => l.id));
  const selectedBranch = !!ctx.orgRole && scope && scope !== "all" && accessibleIds.has(scope) ? scope : null;
  const orgWide = !!ctx.orgRole && !selectedBranch;
  const branchId = selectedBranch ?? ctx.location.id;
  const scopeColumn = orgWide ? "organization_id" : "location_id";
  const scopeValue = orgWide ? ctx.organization.id : branchId;
  const branchName = ctx.accessibleLocations.find((l) => l.id === branchId)?.name ?? ctx.location.name;

  let invoices: InvoiceRow[] | null = null;

  if (query) {
    const [byNumberRes, custRes] = await Promise.all([
      admin
        .from("invoices")
        .select("id, invoice_number, status, total, amount_paid, issued_at, due_at, paid_at, is_demo, customer:customers(id, full_name)")
        .eq(scopeColumn, scopeValue)
        .ilike("invoice_number", `%${query}%`)
        .order("created_at", { ascending: false })
        .limit(200),
      admin
        .from("customers")
        .select("id")
        .eq("organization_id", ctx.organization.id)
        .ilike("full_name", `%${query}%`),
    ]);

    const byNumber = (byNumberRes.data ?? []) as unknown as InvoiceRow[];
    const customerIds = (custRes.data ?? []).map((c: { id: string }) => c.id);
    const existingIds = new Set(byNumber.map((i) => i.id));

    let byCustomer: InvoiceRow[] = [];
    if (customerIds.length > 0) {
      const { data } = await admin
        .from("invoices")
        .select("id, invoice_number, status, total, amount_paid, issued_at, due_at, paid_at, is_demo, customer:customers(id, full_name)")
        .eq(scopeColumn, scopeValue)
        .in("customer_id", customerIds)
        .order("created_at", { ascending: false })
        .limit(200);
      byCustomer = ((data ?? []) as unknown as InvoiceRow[]).filter((i) => !existingIds.has(i.id));
    }

    invoices = [...byNumber, ...byCustomer];
  } else {
    const { data } = await admin
      .from("invoices")
      .select("id, invoice_number, status, total, amount_paid, issued_at, due_at, paid_at, is_demo, customer:customers(id, full_name)")
      .eq(scopeColumn, scopeValue)
      .order("created_at", { ascending: false })
      .limit(200);
    invoices = data as InvoiceRow[] | null;
  }

  const rows = (invoices ?? []).map((inv) => {
    const status =
      inv.status === "sent" && new Date(inv.due_at) < new Date() ? "overdue" : inv.status;
    return { ...inv, computedStatus: status };
  });

  const owed = rows.filter((r) => r.computedStatus === "sent" || r.computedStatus === "overdue");
  const totalOwed = owed.reduce((s, r) => s + outstandingOf(r), 0);
  const totalPaid =
    rows.filter((r) => r.computedStatus === "paid").reduce((s, r) => s + r.total, 0) +
    owed.reduce((s, r) => s + Number(r.amount_paid), 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title="Invoices"
          description={orgWide ? "All invoices across all branches." : `All invoices raised at ${branchName}.`}
        />
        <RunMonthEnd />
      </div>
      <div className="flex flex-wrap gap-3">
        <InvoiceSearch initialQ={query} />
        {ctx.orgRole && ctx.accessibleLocations.length > 1 && (
          <FinanceScopeToggle locations={ctx.accessibleLocations} />
        )}
      </div>

      {!query && rows.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <div className="rounded-lg border p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Outstanding</p>
            <p className="text-2xl font-bold text-ws-amber">{fmt(totalOwed)}</p>
          </div>
          <div className="rounded-lg border p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Received</p>
            <p className="text-2xl font-bold text-ws-green">{fmt(totalPaid)}</p>
          </div>
          <div className="rounded-lg border p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Total invoices</p>
            <p className="text-2xl font-bold">{rows.length}</p>
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center">
          <p className="text-xs text-ws-text-3">
            {query ? `No invoices match "${query}"` : "No invoices yet"}
          </p>
          {!query && (
            <p className="mt-2 text-sm text-muted-foreground">
              Complete a job and create an invoice from the job card.
            </p>
          )}
        </div>
      ) : (
        <div className="sm:overflow-x-auto sm:rounded-lg sm:border">
          {query && (
            <div className="pb-2 text-xs text-muted-foreground sm:border-b sm:bg-muted/30 sm:px-4 sm:py-2">
              {rows.length} result{rows.length !== 1 ? "s" : ""} for &ldquo;{query}&rdquo;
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
                    <span className="font-semibold tabular-nums">{fmt(inv.total)}</span>
                  </span>
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0 text-xs text-muted-foreground">
                      <span className="font-mono">{inv.invoice_number}</span> {inv.is_demo && <DemoChip />}
                      <span className="block">Due {new Date(inv.due_at).toLocaleDateString("en-GB")}</span>
                    </span>
                    <InvoiceStatus status={inv.computedStatus} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          <table className="hidden w-full min-w-[700px] text-sm sm:table">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-4 py-2 font-medium">Number</th>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium">Issued</th>
                <th className="px-4 py-2 font-medium">Due</th>
                <th className="px-4 py-2 font-medium text-right">Total</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((inv) => (
                <tr key={inv.id} className="border-t">
                  <td className="px-4 py-2 font-mono">
                    {inv.invoice_number} {inv.is_demo && <DemoChip />}
                  </td>
                  <td className="px-4 py-2">
                    {inv.customer ? (
                      <Link href={`/staff/customers/${inv.customer.id}`} className="underline">
                        {inv.customer.full_name ?? "Unknown"}
                      </Link>
                    ) : "—"}
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">
                    {new Date(inv.issued_at).toLocaleDateString("en-GB")}
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">
                    {new Date(inv.due_at).toLocaleDateString("en-GB")}
                  </td>
                  <td className="px-4 py-2 text-right font-medium tabular-nums">
                    {fmt(inv.total)}
                  </td>
                  <td className="px-4 py-2">
                    <InvoiceStatus status={inv.computedStatus} />
                  </td>
                  <td className="px-4 py-2 text-right">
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
    </div>
  );
}
