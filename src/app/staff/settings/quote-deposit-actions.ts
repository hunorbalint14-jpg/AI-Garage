"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { normaliseDepositMinTotal, normaliseDepositPct } from "@/lib/settings-validation";

export type SaveDepositResult = { error: string } | { success: true; pct: number; minTotal: number | null };

export async function saveQuoteDepositPct(formData: FormData): Promise<SaveDepositResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "org_settings")) {
    return { error: "Permission denied." };
  }

  const raw = (formData.get("pct") as string | null)?.trim() || "0";
  const parsed = normaliseDepositPct(raw);
  if ("error" in parsed) return parsed;
  const rounded = parsed.value;
  const parsedMin = normaliseDepositMinTotal(formData.get("min_total"));
  if ("error" in parsedMin) return parsedMin;
  const minTotal = parsedMin.value;

  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({ quote_deposit_pct: rounded, quote_deposit_min_total: minTotal })
    .eq("id", ctx.organization.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "settings.update",
    entityType: "organization",
    entityId: ctx.organization.id,
    metadata: { field: "quote_deposit_pct", new_value: rounded, min_total: minTotal },
  });

  revalidatePath("/staff/settings");
  return { success: true, pct: rounded, minTotal };
}
