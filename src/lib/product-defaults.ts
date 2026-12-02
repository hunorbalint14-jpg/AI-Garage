import { createAdminClient } from "@/lib/supabase/admin";
import { DEFAULT_PRODUCTS } from "@/app/staff/products/constants";

// Seed a branch's starter product catalogue when it has none.
//
// Deliberately NOT a "use server" module. It used to be exported from the
// products actions file, which made it a server action anyone could call with
// any locationId, unauthenticated, polluting another tenant's catalogue
// (AI Scan alert #24). Its only caller is the products page, with the
// signed-in staff member's own branch.

export async function seedDefaultProducts(locationId: string) {
  const admin = createAdminClient();
  const { count } = await admin
    .from("products")
    .select("id", { count: "exact", head: true })
    .eq("location_id", locationId);

  if ((count ?? 0) > 0) return;

  await admin.from("products").insert(
    DEFAULT_PRODUCTS.map((p) => ({
      location_id: locationId,
      name: p.name,
      category: p.category,
      unit_price: p.unit_price,
      cost_price: p.cost_price ?? null,
      stock_qty: 0,
      active: true,
    })),
  );
}
