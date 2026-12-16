"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { normaliseNoShowFee } from "@/lib/settings-validation";

export type SaveNoShowFeeResult = { error: string } | { success: true; feePence: number };

// Org-level no-show fee. 0 disables the card-save step on the booking
// widget. Capped at £100 — a "fee", not a fine.
export async function saveNoShowFee(formData: FormData): Promise<SaveNoShowFeeResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") {
    return { error: "Only owners and admins can change this." };
  }

  const parsed = normaliseNoShowFee(((formData.get("fee") as string | null) ?? "").trim() || "0");
  if ("error" in parsed) return parsed;
  const feePence = parsed.value;

  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({ no_show_fee_pence: feePence })
    .eq("id", ctx.organization.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    action: "settings.update",
    entityType: "organization",
    entityId: ctx.organization.id,
    metadata: { no_show_fee_pence: feePence },
  });

  revalidatePath("/staff/settings");
  return { success: true, feePence };
}
