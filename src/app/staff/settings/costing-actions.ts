"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { normaliseHourlyRate } from "@/lib/settings-validation";

// Labour rates.
//  - labour_cost_rate (#502): what an hour on the clock costs the business.
//    Powers labour cost + gross profit; unset = those figures render as unknown.
//  - labour_charge_rate: what a customer pays per hour, ex-VAT. Prefills new
//    labour lines on quotes; unset = labour lines start blank.
// Empty clears either one.

export type SaveCostingResult = { error: string } | { success: true };

function parseOptionalRate(formData: FormData, field: string, label: string): { error: string } | { value: number | null } | null {
  if (!formData.has(field)) return null;
  const raw = ((formData.get(field) as string | null) ?? "").trim();
  if (raw === "") return { value: null };
  const parsed = normaliseHourlyRate(raw);
  return "error" in parsed ? { error: `${label} must be between 0 and 1000 £/hour (leave empty to unset).` } : parsed;
}

export async function saveLabourCostRate(formData: FormData): Promise<SaveCostingResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "org_settings")) return { error: "Permission denied." };

  const cost = parseOptionalRate(formData, "rate", "Labour cost rate");
  const charge = parseOptionalRate(formData, "charge_rate", "Labour charge-out rate");
  if (cost && "error" in cost) return cost;
  if (charge && "error" in charge) return charge;

  const update: { labour_cost_rate?: number | null; labour_charge_rate?: number | null } = {};
  if (cost) update.labour_cost_rate = cost.value;
  if (charge) update.labour_charge_rate = charge.value;
  if (Object.keys(update).length === 0) return { success: true };

  const admin = createAdminClient();
  const { error } = await admin.from("organizations").update(update).eq("id", ctx.organization.id);
  if (error) return { error: error.message };

  for (const [field, value] of Object.entries(update)) {
    await logAudit({
      organizationId: ctx.organization.id,
      actorUserId: ctx.user.id,
      actorEmail: ctx.user.email ?? null,
      action: "settings.update",
      entityType: "organization",
      entityId: ctx.organization.id,
      metadata: { field, new_value: value },
    });
  }

  revalidatePath("/staff/settings");
  return { success: true };
}
