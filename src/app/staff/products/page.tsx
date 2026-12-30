import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { seedDefaultProducts } from "@/lib/product-defaults";
import { LoadFailed } from "@/components/staff/load-failed";
import { ProductManager } from "./product-manager";

export const metadata = { title: "Products" };

export const dynamic = "force-dynamic";

type ProductRow = {
  id: string;
  name: string;
  category: string;
  sku: string | null;
  supplier: string | null;
  unit_price: number;
  cost_price: number | null;
  stock_qty: number;
  reorder_at: number | null;
  active: boolean;
};

export default async function ProductsPage() {
  const ctx = await requireStaffContext();
  const admin = createAdminClient();
  const canEdit = hasPermission(ctx, "products");

  await seedDefaultProducts(ctx.location.id);

  const { data, error } = await admin
    .from("products")
    .select("id, name, category, sku, supplier, unit_price, cost_price, stock_qty, reorder_at, active")
    .eq("location_id", ctx.location.id)
    .order("category", { ascending: true })
    .order("name", { ascending: true });

  if (error) console.error("[products] list failed to load", error);
  const products = (data ?? []) as ProductRow[];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Products</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Parts catalogue. Edit prices and stock inline. Use Order to search UK parts suppliers.
        </p>
      </div>

      {error ? <LoadFailed what="Your products" /> : <ProductManager products={products} canEdit={canEdit} />}
    </div>
  );
}
