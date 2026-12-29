"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { DASHBOARD_TILES } from "@/lib/dashboard";

/** Saves which tiles the whole garage sees. The form sends the ticked ones; the rest are hidden. */
export async function saveDashboardTiles(formData: FormData): Promise<{ error: string } | { success: true }> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "org_settings")) return { error: "Permission denied." };

  const shown = formData.getAll("tile");
  const hidden = DASHBOARD_TILES.map((t) => t.key).filter((key) => !shown.includes(key));

  const { error } = await createAdminClient()
    .from("organizations")
    .update({ dashboard_hidden_tiles: hidden })
    .eq("id", ctx.organization.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "settings.update",
    entityType: "organization",
    entityId: ctx.organization.id,
    metadata: { field: "dashboard_hidden_tiles", new_value: hidden },
  });

  revalidatePath("/staff");
  return { success: true };
}
