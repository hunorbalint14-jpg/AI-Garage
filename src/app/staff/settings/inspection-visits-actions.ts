"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { validateVisitSettings } from "@/lib/visits";

/** Where the active branch does pre-purchase inspections, and what a visit costs. */
export async function saveInspectionVisits(formData: FormData): Promise<{ error: string } | { success: true }> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "org_settings")) return { error: "Permission denied." };
  // The form names its branch, so a switch in another tab can't save it to the wrong one.
  if (formData.get("locationId") !== ctx.location.id) {
    return { error: "You've switched branch since opening this page. Reload it and try again." };
  }

  const admin = createAdminClient();
  const { data: branch } = await admin.from("locations").select("address").eq("id", ctx.location.id).maybeSingle();
  const parsed = validateVisitSettings(formData, !!(branch as { address: string | null } | null)?.address?.trim());
  if ("error" in parsed) return parsed;

  const { error } = await admin.from("locations").update({ inspection_visits: parsed.value }).eq("id", ctx.location.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "settings.update",
    entityType: "location",
    entityId: ctx.location.id,
    metadata: { inspection_visits: parsed.value },
  });
  revalidatePath("/staff/settings");
  return { success: true };
}
