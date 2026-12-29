import { redirect } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/staff/page-header";
import Link from "next/link";
import { RevenueChart } from "./revenue-chart-lazy";
import { FinanceScopeToggle } from "@/components/staff/finance-scope-toggle";
import { WorkshopBadge, type WorkshopTone } from "@/components/staff/workshop";

export const metadata = { title: "Revenue" };

type InvoiceRow = {
  id: string;
  invoice_number: string;
  total: number;
  status: string;
  issued_at: string;
  due_at: string;
  paid_at: string | null;
  customer: { id: string; full_name: string | null } | null;
};

// Shape returned by the revenue_stats SQL function (see migration
// 20261228180000_takings.sql). Aggregates are computed in the database
// so they stay exact at any invoice volume.
type RevenueStats = {
  revenue_this_month: number;
  revenue_ytd: number;
  total_paid: number;
  paid_count: number;
  outstanding: number;
  overdue: number;
  monthly_revenue: { month_start: string; revenue: number }[];
};

function fmt(n: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

function StatCard({ label, value, sub, accent, href }: { label: string; value: string; sub?: string; accent?: "green" | "amber" | "red"; href?: string }) {
  const colours = { green: "text-ws-green", amber: "text-ws-amber", red: "text-ws-red" };
  const box = "rounded-xl border p-5 bg-card";
  const inner = (
    <>
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <p className={`mt-2 text-xl sm:text-2xl font-bold tabular-nums ${accent ? colours[accent] : ""}`}>{value}</p>
      {sub && <p className={`mt-1 text-xs text-muted-foreground ${href ? "underline" : ""}`}>{sub}</p>}
    </>
  );
  return href ? <Link href={href} className={`${box} hover:bg-muted/50`}>{inner}</Link> : <div className={box}>{inner}</div>;
}

export default async function RevenuePage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string }>;
}) {
  const ctx = await requireStaffContext();
  // Org roles get the roll-up; location staff with the `revenue` permission
  // (manager/parts/bookkeeper templates) get their branch view — the nav
  // shows Revenue to them, so this page must not bounce them back.
  if (!ctx.orgRole && !hasPermission(ctx, "revenue")) redirect("/staff");

  // Org roles default to the all-locations roll-up; ?scope=<locationId> drops to
  // a specific branch (any accessible branch, not just the active one).
  // Location staff are always scoped to their active branch.
  const { scope } = await searchParams;
  const accessibleIds = new Set(ctx.accessibleLocations.map((l) => l.id));
  const selectedBranch =
    !!ctx.orgRole && scope && scope !== "all" && accessibleIds.has(scope) ? scope : null;
  const orgWide = !!ctx.orgRole && !selectedBranch;
  const branchId = selectedBranch ?? ctx.location.id;
  const branchName = ctx.accessibleLocations.find((l) => l.id === branchId)?.name ?? ctx.location.name;
  const locationIds = ctx.accessibleLocations.map((l) => l.id);

  const admin = createAdminClient();
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split("T")[0];

  const [statsRes, recentInvoicesRes, jobsThisMonthRes] = await Promise.all([
    orgWide
      ? admin.rpc("revenue_stats_org", { p_organization_id: ctx.organization.id }).single()
      : admin.rpc("revenue_stats", { p_location_id: branchId }).single(),
    (orgWide
      ? admin
          .from("invoices")
          .select("id, invoice_number, total, status, issued_at, due_at, paid_at, customer:customers(id, full_name)")
          .eq("organization_id", ctx.organization.id)
      : admin
          .from("invoices")
          .select("id, invoice_number, total, status, issued_at, due_at, paid_at, customer:customers(id, full_name)")
          .eq("location_id", branchId)
    )
      .order("issued_at", { ascending: false })
      .limit(10),
    (orgWide
      ? admin.from("jobs").select("id", { count: "exact", head: true }).in("location_id", locationIds)
      : admin.from("jobs").select("id", { count: "exact", head: true }).eq("location_id", branchId)
    )
      .in("status", ["complete", "invoiced"])
      .gte("completed_at", monthStart),
  ]);

  // Zeros here would look like a garage that took nothing, so show the error page instead.
  const failed = statsRes.error ?? recentInvoicesRes.error ?? jobsThisMonthRes.error;
  if (failed) throw new Error(`Revenue figures: ${failed.message}`);

  const stats = statsRes.data as RevenueStats;
  const recentInvoices = (recentInvoicesRes.data ?? []) as unknown as InvoiceRow[];
  const jobsThisMonth = jobsThisMonthRes.count ?? 0;

  const revenueThisMonth = Number(stats.revenue_this_month);
  const revenueYtd = Number(stats.revenue_ytd);
  const paidCount = Number(stats.paid_count);
  const avgInvoice = paidCount > 0 ? Number(stats.total_paid) / paidCount : 0;
  const outstanding = Number(stats.outstanding);
  const overdue = Number(stats.overdue);

  const chartData = stats.monthly_revenue.map((m) => ({
    // month_start is a plain YYYY-MM-DD; parse as UTC to avoid TZ drift.
    month: new Date(`${m.month_start}T00:00:00Z`).toLocaleDateString("en-GB", {
      month: "short",
      year: "2-digit",
      timeZone: "UTC",
    }),
    revenue: Number(m.revenue),
  }));
  const invoicesHref = (status: string) =>
    `/staff/invoices?status=${status}${selectedBranch ? `&scope=${selectedBranch}` : ""}`;
  const STATUS_TONE: Record<string, WorkshopTone> = {
    draft: "neutral",
    sent: "blue",
    paid: "green",
    overdue: "red",
    part_refunded: "amber",
    refunded: "purple",
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        title="Revenue"
        description={orgWide ? "Money received and still to come, across all branches" : `Money received and still to come at ${branchName}`}
      />
      {!!ctx.orgRole && ctx.accessibleLocations.length > 1 && <FinanceScopeToggle locations={ctx.accessibleLocations} />}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <StatCard label="This month" value={fmt(revenueThisMonth)} sub="paid, after refunds" accent="green" />
        <StatCard label="Year to date" value={fmt(revenueYtd)} sub="paid, after refunds" />
        <StatCard label="Outstanding" value={fmt(outstanding)} sub="sent, not paid yet" href={invoicesHref("unpaid")} accent={outstanding > 0 ? "amber" : undefined} />
        <StatCard label="Overdue" value={fmt(overdue)} sub="past the due date" href={invoicesHref("overdue")} accent={overdue > 0 ? "red" : undefined} />
        <StatCard label="Average invoice" value={fmt(avgInvoice)} sub={`${paidCount} paid`} />
      </div>

      <section>
        <h2 className="mb-3 text-base font-semibold">Money received, last 6 months</h2>
        <div className="rounded-xl border p-4 bg-card">
          <RevenueChart data={chartData} />
        </div>
      </section>

      <div className="grid sm:grid-cols-2 gap-6">
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold">Recent invoices</h2>
            <Link href="/staff/invoices" className="text-sm underline text-muted-foreground">
              View all
            </Link>
          </div>
          {recentInvoices.length === 0 ? (
            <p className="text-xs text-ws-text-3">No invoices yet</p>
          ) : (
            <div className="rounded-lg border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <th className="px-3 py-2 font-medium">Customer</th>
                    <th className="px-3 py-2 font-medium text-right">Total</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recentInvoices.map((inv) => {
                    const computedStatus =
                      inv.status === "sent" && new Date(inv.due_at) < now ? "overdue" : inv.status;
                    return (
                      <tr key={inv.id} className="border-t">
                        <td className="px-3 py-2">
                          <Link href={`/staff/invoices/${inv.id}`} className="underline">
                            {inv.customer?.full_name ?? "—"}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium">{fmt(inv.total)}</td>
                        <td className="px-3 py-2">
                          <WorkshopBadge tone={STATUS_TONE[computedStatus] ?? "neutral"}>
                            {computedStatus.replace(/_/g, " ")}
                          </WorkshopBadge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section>
          <h2 className="mb-3 text-base font-semibold">This month</h2>
          <div className="rounded-xl border p-5 bg-card flex flex-col gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Jobs completed</p>
              <p className="text-3xl font-bold mt-1">{jobsThisMonth}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Received</p>
              <p className="text-3xl font-bold mt-1 text-ws-green">{fmt(revenueThisMonth)}</p>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Received this year</p>
              <p className="text-3xl font-bold mt-1">{fmt(revenueYtd)}</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
