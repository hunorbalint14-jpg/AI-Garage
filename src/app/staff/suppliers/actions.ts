"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { supplierUpdateFields, type SupplierUpdate } from "@/lib/catalogue-updates";

type ActionResult = { error: string } | { success: true };

export async function createSupplier(formData: FormData): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "products")) return { error: "Permission denied." };

  const name = (formData.get("name") as string | null)?.trim();
  const contactEmail = (formData.get("contactEmail") as string | null)?.trim() || null;
  const contactPhone = (formData.get("contactPhone") as string | null)?.trim() || null;
  const notes = (formData.get("notes") as string | null)?.trim() || null;
  if (!name) return { error: "Name is required." };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("suppliers")
    .insert({ location_id: ctx.location.id, name, contact_email: contactEmail, contact_phone: contactPhone, notes })
    .select("id")
    .single();
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "supplier.create",
    entityType: "supplier",
    entityId: data.id,
    metadata: { name },
  });

  revalidatePath("/staff/suppliers");
  return { success: true };
}

export async function updateSupplier(
  supplierId: string,
  fields: SupplierUpdate,
): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "products")) return { error: "Permission denied." };
  // Server actions accept any JSON, so copy only the editable columns
  // (AI Scan alert #40).
  const update = supplierUpdateFields(fields);
  if (!update.ok) return { error: update.error };

  const admin = createAdminClient();
  const { error } = await admin
    .from("suppliers")
    .update(update.values)
    .eq("id", supplierId)
    .eq("location_id", ctx.location.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "supplier.update",
    entityType: "supplier",
    entityId: supplierId,
    metadata: { fields: update.values },
  });

  revalidatePath("/staff/suppliers");
  return { success: true };
}

export async function deleteSupplier(supplierId: string): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "products")) return { error: "Permission denied." };

  const admin = createAdminClient();
  const { error } = await admin.from("suppliers").delete().eq("id", supplierId).eq("location_id", ctx.location.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "supplier.delete",
    entityType: "supplier",
    entityId: supplierId,
  });

  revalidatePath("/staff/suppliers");
  return { success: true };
}
