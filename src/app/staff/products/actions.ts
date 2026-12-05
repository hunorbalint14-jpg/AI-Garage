"use server";

import { revalidatePath, updateTag } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { locationCacheTag } from "@/lib/location-cache";
import { PRODUCT_CATEGORIES } from "./constants";
import { logAudit } from "@/lib/audit";
import { applyStockDelta } from "@/lib/stock";
import { productUpdateFields, type ProductUpdate } from "@/lib/catalogue-updates";

type ActionResult = { error: string } | { success: true };


export async function createProduct(formData: FormData): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "products")) {
    return { error: "Permission denied." };
  }

  const name = (formData.get("name") as string | null)?.trim();
  const category = (formData.get("category") as string | null)?.trim();
  const sku = (formData.get("sku") as string | null)?.trim() || null;
  const supplier = (formData.get("supplier") as string | null)?.trim() || null;
  const unitPrice = parseFloat(formData.get("unitPrice") as string);
  const costPrice = parseFloat(formData.get("costPrice") as string);
  const stockQty = parseInt(formData.get("stockQty") as string, 10);
  const reorderAt = parseInt(formData.get("reorderAt") as string, 10);

  if (!name) return { error: "Name is required." };
  if (!category || !PRODUCT_CATEGORIES.includes(category as never)) return { error: "Invalid category." };
  if (Number.isNaN(unitPrice) || unitPrice < 0) return { error: "Invalid unit price." };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("products")
    .insert({
      location_id: ctx.location.id,
      name,
      category,
      sku,
      supplier,
      unit_price: unitPrice,
      cost_price: Number.isNaN(costPrice) ? null : costPrice,
      stock_qty: Number.isNaN(stockQty) ? 0 : stockQty,
      reorder_at: Number.isNaN(reorderAt) ? null : reorderAt,
    })
    .select("id")
    .single();
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "product.create",
    entityType: "product",
    entityId: data.id,
    metadata: { name, category, sku, supplier, unit_price: unitPrice },
  });

  revalidatePath("/staff/products");
  updateTag(locationCacheTag("products", ctx.location.id));
  return { success: true };
}

export async function updateProduct(
  productId: string,
  fields: ProductUpdate,
): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "products")) {
    return { error: "Permission denied." };
  }
  // Server actions accept any JSON, so copy only the editable columns
  // (AI Scan alert #40).
  const update = productUpdateFields(fields);
  if (!update.ok) return { error: update.error };

  const admin = createAdminClient();
  const { error } = await admin
    .from("products")
    .update(update.values)
    .eq("id", productId)
    .eq("location_id", ctx.location.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "product.update",
    entityType: "product",
    entityId: productId,
    metadata: { fields: update.values },
  });

  revalidatePath("/staff/products");
  updateTag(locationCacheTag("products", ctx.location.id));
  return { success: true };
}

export async function deleteProduct(productId: string): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "products")) {
    return { error: "Permission denied." };
  }
  const admin = createAdminClient();
  const { error } = await admin
    .from("products")
    .delete()
    .eq("id", productId)
    .eq("location_id", ctx.location.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "product.delete",
    entityType: "product",
    entityId: productId,
  });

  revalidatePath("/staff/products");
  updateTag(locationCacheTag("products", ctx.location.id));
  return { success: true };
}

export async function adjustStock(productId: string, delta: number): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "products")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const res = await applyStockDelta(admin, {
    productId,
    locationId: ctx.location.id,
    delta,
    reason: "manual",
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
  });
  if (!res.ok) return { error: "Product not found or update failed." };

  revalidatePath("/staff/products");
  updateTag(locationCacheTag("products", ctx.location.id));
  return { success: true };
}
