import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { PageHeader } from "@/components/staff/page-header";
import { ShowingLatest } from "@/components/staff/showing-latest";
import { allRows } from "@/lib/all-rows";
import { FinanceScopeToggle } from "@/components/staff/finance-scope-toggle";
import { WorkshopBadge, type WorkshopTone } from "@/components/staff/workshop";
import { notFound } from "next/navigation";
import { canViewInvoices } from "@/lib/staff-access";

export const metadata = { title: "Finance" };

export const dynamic = "force-dynamic";

// Bumper "Spread the cost" applications raised at this location — quotes and
// invoices alike. Read-only oversight: who started finance, what completed
// (and so settled the invoice), what stalled. Scoped to ctx.location, so a
// staff member only ever sees their own location's applications.

type AppRow = {
  id: string;
  provider: string;
  subject_type: string;
  subject_id: string;
  subject_ref: string | null;
  amount: number;
  status: string;
  created_at: string;
};

const STATUS_TONE: Record<string, WorkshopTone> = {
  pending: "neutral",
  in_progress: "blue",
  completed: "green",
  failed: "red",
  cancelled: "amber",
  error: "red",
};

function fmt(n: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string }>;
}) {
  const ctx = await requireStaffContext();
  if (!canViewInvoices(ctx)) notFound();
  const admin = createAdminClient();

  // Org finance roles (owner/admin/accountant) default to all-locations;
  // ?scope=<locationId> drops to a specific branch. Location-only staff stay
  // scoped to their branch.
  const { scope } = await searchParams;
  const accessibleIds = new Set(ctx.accessibleLocations.map((l) => l.id));
  const selectedBranch = !!ctx.orgRole && scope && scope !== "all" && accessibleIds.has(scope) ? scope : null;
  const orgWide = !!ctx.orgRole && !selectedBranch;
  const branchId = selectedBranch ?? ctx.location.id;
  const branchName = ctx.accessibleLocations.find((l) => l.id === branchId)?.name ?? ctx.location.name;

  // The boxes count every application, the list shows the newest.
  const totals = await allRows<{ amount: number; status: string }>((a, b) =>
    admin
      .from("finance_applications")
      .select("amount, status")
      .eq(orgWide ? "organization_id" : "location_id", orgWide ? ctx.organization.id : branchId)
      .order("id")
      .range(a, b),
  );

  const { data, error } = await (orgWide
    ? admin
        .from("finance_applications")
        .select("id, provider, subject_type, subject_id, subject_ref, amount, status, created_at")
        .eq("organization_id", ctx.organization.id)
    : admin
        .from("finance_applications")
        .select("id, provider, subject_type, subject_id, subject_ref, amount, status, created_at")
        .eq("location_id", branchId)
  )
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`Finance: ${error.message}`);
  const apps = (data ?? []) as AppRow[];

  // Enrich invoice subjects with their number + customer in one batched read.
  const invoiceIds = apps.filter((a) => a.subject_type === "invoice").map((a) => a.subject_id);
  const invoiceMap = new Map<string, { invoice_number: string; customer: string | null }>();
  if (invoiceIds.length > 0) {
    const { data: invs } = await admin
      .from("invoices")
      .select("id, invoice_number, customer:customers(full_name)")
      .in("id", invoiceIds);
    type InvEnrich = { id: string; invoice_number: string; customer: { full_name: string | null } | null };
    for (const inv of (invs ?? []) as unknown as InvEnrich[]) {
      invoiceMap.set(inv.id, { invoice_number: inv.invoice_number, customer: inv.customer?.full_name ?? null });
    }
  }

  // Quotes made from a job take their customer from the job.
  const quoteIds = apps.filter((a) => a.subject_type !== "invoice").map((a) => a.subject_id);
  const quoteMap = new Map<string, { title: string | null; customer: string | null }>();
  if (quoteIds.length > 0) {
    const { data: quotes } = await admin
      .from("quotes")
      .select("id, title, customer:customers(full_name), job:jobs(customer:customers(full_name))")
      .in("id", quoteIds);
    type Named = { full_name: string | null } | null;
    type QuoteEnrich = { id: string; title: string | null; customer: Named; job: { customer: Named } | null };
    for (const q of (quotes ?? []) as unknown as QuoteEnrich[]) {
      quoteMap.set(q.id, { title: q.title, customer: (q.customer ?? q.job?.customer)?.full_name ?? null });
    }
  }

  const completedTotal = totals
    .filter((a) => a.status === "completed")
    .reduce((s, a) => s + Number(a.amount), 0);
  const openCount = totals.filter((a) => a.status === "pending" || a.status === "in_progress").length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Finance"
        description={
          orgWide
            ? "Customers who asked to spread the cost with Bumper, across all branches."
            : `Customers who asked to spread the cost with Bumper at ${branchName}.`
        }
      />
      {ctx.orgRole && ctx.accessibleLocations.length > 1 && (
        <FinanceScopeToggle locations={ctx.accessibleLocations} />
      )}

      {apps.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <div className="rounded-lg border p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Paid by finance</p>
            <p className="text-2xl font-bold text-ws-green">{fmt(completedTotal)}</p>
          </div>
          <div className="rounded-lg border p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">In progress</p>
            <p className="text-2xl font-bold text-ws-blue">{openCount}</p>
          </div>
          <div className="rounded-lg border p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">Applications</p>
            <p className="text-2xl font-bold">{totals.length}</p>
          </div>
        </div>
      )}

      {apps.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center">
          <p className="text-xs text-ws-text-3">No finance applications yet</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Customers start these from the &ldquo;Spread the cost&rdquo; option on their quote or
            invoice. Turn it on in{" "}
            <Link href="/staff/settings?tab=payments" className="underline">Settings, Payments &amp; Quotes</Link>.
          </p>
        </div>
      ) : (
        <div className="@container overflow-x-auto rounded-lg border">
          <table className="phone-cards w-full text-sm">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="px-4 py-2 font-medium">Started</th>
                <th className="px-4 py-2 font-medium">For</th>
                <th className="px-4 py-2 font-medium">Customer</th>
                <th className="px-4 py-2 font-medium text-right">Amount</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Provider</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((a) => {
                const isInvoice = a.subject_type === "invoice";
                const invoice = invoiceMap.get(a.subject_id);
                const quote = quoteMap.get(a.subject_id);
                const label = isInvoice
                  ? `Invoice ${invoice?.invoice_number ?? ""}`.trim()
                  : `Quote${quote?.title ? `: ${quote.title}` : ""}`;
                return (
                  <tr key={a.id} className="border-t">
                    <td className="px-4 py-2 text-muted-foreground">
                      {new Date(a.created_at).toLocaleDateString("en-GB")}
                    </td>
                    <td className="px-4 py-2">
                      <Link href={`/staff/${isInvoice ? "invoices" : "quotes"}/${a.subject_id}`} className="underline">
                        {label}
                      </Link>
                    </td>
                    <td className="px-4 py-2">{(isInvoice ? invoice : quote)?.customer ?? "—"}</td>
                    <td className="px-4 py-2 text-right font-medium tabular-nums narrow:order-1">{fmt(Number(a.amount))}</td>
                    <td className="px-4 py-2">
                      <WorkshopBadge tone={STATUS_TONE[a.status] ?? "neutral"}>
                        {a.status.replace(/_/g, " ")}
                      </WorkshopBadge>
                    </td>
                    <td className="px-4 py-2 capitalize text-muted-foreground">{a.provider}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {totals.length > apps.length && <ShowingLatest limit={200} entity="applications" />}
    </div>
  );
}
