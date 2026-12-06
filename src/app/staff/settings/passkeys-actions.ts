"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { checkPasskeyChange, passkeyChangeRefusal } from "@/lib/webauthn/passkey-change";

export async function deletePasskey(
  credentialId: string,
): Promise<{ error: string; stepUpRequired?: true; enrolmentCodeRequired?: true } | { success: true }> {
  const ctx = await requireStaffContext();
  const admin = createAdminClient();
  // Removing a passkey needs a step-up with one, or a password-only session
  // could delete them all and enrol its own "first" passkey (AI Scan alert #43).
  const check = await checkPasskeyChange(admin, { userId: ctx.user.id, sessionId: ctx.sessionId });
  if (!check.ok) return passkeyChangeRefusal(check);
  const { error } = await admin
    .from("webauthn_credentials")
    .delete()
    .eq("credential_id", credentialId)
    .eq("user_id", ctx.user.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "passkey.revoke",
    entityType: "webauthn_credential",
    entityId: credentialId,
  });

  revalidatePath("/staff/settings");
  return { success: true };
}
