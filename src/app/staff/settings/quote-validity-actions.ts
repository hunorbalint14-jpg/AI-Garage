"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { normaliseQuoteValidityDays } from "@/lib/settings-validation";

export type SaveValidityResult = { error: string } | { success: true; days: number };

export async function saveQuoteValidityDays(formData: FormData): Promise<SaveValidityResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "org_settings")) {
    return { error: "Permission denied." };
  }

  const raw = (formData.get("days") as string | null)?.trim() ?? "30";
  const parsed = normaliseQuoteValidityDays(raw);
  if ("error" in parsed) return parsed;
  const days = parsed.value;

  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({ quote_validity_days: days })
    .eq("id", ctx.organization.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "settings.update",
    entityType: "organization",
    entityId: ctx.organization.id,
    metadata: { field: "quote_validity_days", new_value: days },
  });

  revalidatePath("/staff/settings");
  return { success: true, days };
}
