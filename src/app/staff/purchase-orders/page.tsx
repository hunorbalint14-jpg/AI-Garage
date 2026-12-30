import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/all-rows";
import { suggestReorders } from "@/lib/inventory";
import { listSupplierIntegrations } from "@/lib/suppliers/connectors";
import { LoadFailed } from "@/components/staff/load-failed";
import { PageHeader } from "@/components/staff/page-header";
import { PurchaseOrderManager, type PODraft, type PORow, type POSupplier } from "./po-manager";

export const metadata = { title: "Purchase orders" };

export const dynamic = "force-dynamic";

type RawProduct = {
  id: string;
  name: string;
  supplier: string | null;
  cost_price: number | null;
  unit_price: number;
  stock_qty: number;
  reorder_at: number | null;
};

// The parts on a job that aren't on an order yet, as a new order to check.
async function draftForJob(admin: ReturnType<typeof createAdminClient>, jobId: string, locationId: string, suppliers: POSupplier[]): Promise<PODraft | null> {
  const { data, error } = await admin
    .from("job_items")
    .select("id, description, quantity, unit_cost, product_id, product:products(supplier), ordered:purchase_order_items(id), job:jobs!inner(location_id, vehicle:vehicles(registration))")
    .eq("job_id", jobId)
    .eq("type", "part")
    .eq("job.location_id", locationId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  type Line = {
    id: string;
    description: string;
    quantity: number;
    unit_cost: number | null;
    product_id: string | null;
    product: { supplier: string | null } | null;
    ordered: { id: string }[];
    job: { vehicle: { registration: string } | null };
  };
  const lines = ((data ?? []) as unknown as Line[]).filter((l) => l.ordered.length === 0);
  if (lines.length === 0) return null;
  // Only fill the supplier in when every part comes from the same one.
  const names = new Set(lines.map((l) => l.product?.supplier?.trim().toLowerCase() ?? ""));
  const supplier = names.size === 1 ? suppliers.find((s) => names.has(s.name.trim().toLowerCase())) : undefined;
  return {
    supplierId: supplier?.id ?? null,
    reference: lines[0].job.vehicle?.registration ?? "",
    lines: lines.map((l) => ({
      productId: l.product_id,
      description: l.description,
      quantity: Number(l.quantity),
      unitCost: Number(l.unit_cost ?? 0),
      jobItemId: l.id,
    })),
  };
}

export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const { job: jobId } = await searchParams;
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "products")) {
    return <p className="text-sm text-muted-foreground">You don&apos;t have access to purchase orders.</p>;
  }
  const canEdit = hasPermission(ctx, "products");

  const admin = createAdminClient();
  const [poRes, suppliersRes, products, integrations] = await Promise.all([
    admin
      .from("purchase_orders")
      .select(
        "id, reference, status, ordered_at, received_at, created_at, supplier_id, sent_at, sent_channel, supplier_order_ref, confirmation_imported_at, supplier:suppliers(name), items:purchase_order_items(id, description, quantity, unit_cost, product_id, job_item:job_items(job_id))",
      )
      .eq("location_id", ctx.location.id)
      .order("created_at", { ascending: false }),
    admin.from("suppliers").select("id, name").eq("location_id", ctx.location.id).order("name", { ascending: true }),
    allRows<RawProduct>((from, to) =>
      admin
        .from("products")
        .select("id, name, supplier, cost_price, unit_price, stock_qty, reorder_at")
        .eq("location_id", ctx.location.id)
        .eq("active", true)
        .order("name")
        .order("id")
        .range(from, to),
    ),
    listSupplierIntegrations(ctx.location.id),
  ]);

  const loadError = poRes.error ?? suppliersRes.error;
  if (loadError) console.error("[purchase-orders] list failed to load", loadError);

  type RawPO = {
    id: string;
    reference: string | null;
    status: string;
    ordered_at: string | null;
    received_at: string | null;
    created_at: string;
    supplier_id: string | null;
    sent_at: string | null;
    sent_channel: string | null;
    supplier_order_ref: string | null;
    confirmation_imported_at: string | null;
    supplier: { name: string } | null;
    items: { id: string; description: string; quantity: number; unit_cost: number; product_id: string | null; job_item: { job_id: string } | null }[] | null;
  };

  // Which suppliers can actually be ordered from — drives the "Send to
  // supplier" button, so it never appears on an order that would only error.
  const orderableSupplierIds = [...integrations.values()].filter((i) => i.enabled).map((i) => i.supplierId);

  const orders: PORow[] = ((poRes.data ?? []) as unknown as RawPO[]).map((po) => ({
    id: po.id,
    reference: po.reference,
    status: po.status,
    orderedAt: po.ordered_at,
    receivedAt: po.received_at,
    createdAt: po.created_at,
    supplierId: po.supplier_id,
    supplierName: po.supplier?.name ?? null,
    sentAt: po.sent_at,
    sentChannel: po.sent_channel,
    supplierOrderRef: po.supplier_order_ref,
    confirmationImportedAt: po.confirmation_imported_at,
    items: (po.items ?? []).map(({ job_item, ...it }) => ({ ...it, jobId: job_item?.job_id ?? null })),
  }));

  const suppliers = (suppliersRes.data ?? []) as POSupplier[];
  const onOrder = new Set(
    orders
      .filter((o) => o.status === "draft" || o.status === "ordered")
      .flatMap((o) => o.items.flatMap((it) => it.product_id ?? [])),
  );
  const jobDraft = jobId ? await draftForJob(admin, jobId, ctx.location.id, suppliers) : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Purchase orders"
        description="Raise orders to your suppliers. Receiving an order adds its parts back into stock."
      />
      {jobId && !jobDraft && (
        <p className="text-sm text-muted-foreground">Every part on that job is already on an order.</p>
      )}
      {loadError ? (
        <LoadFailed what="Your purchase orders" />
      ) : (
        <PurchaseOrderManager
          key={jobId ?? ""}
          orders={orders}
          suppliers={suppliers}
          products={products}
          lowStock={suggestReorders(products, suppliers, onOrder)}
          jobDraft={jobDraft}
          canEdit={canEdit}
          orderableSupplierIds={orderableSupplierIds}
        />
      )}
    </div>
  );
}
