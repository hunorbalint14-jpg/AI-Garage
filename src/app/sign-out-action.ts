"use server";

import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { getCurrentTenant } from "@/lib/tenant-data";
import { MFA_COOKIE } from "@/lib/mfa-cookie";

/**
 * Server action that logs an audit entry and signs the user out.
 * Replaces the direct client-side `supabase.auth.signOut()` calls in
 * the staff and customer sign-out buttons so that logouts are recorded.
 */
export async function signOutWithAudit(
  portal: "staff" | "customer",
): Promise<void> {
  const supabase = await createClient();
  const [{ data: { user } }, { data: claimsData }, tenant] = await Promise.all([
    supabase.auth.getUser(),
    supabase.auth.getClaims(),
    getCurrentTenant(),
  ]);
  const sessionId = claimsData?.claims?.session_id;

  if (user) {
    await logAudit({
      action: "auth.logout",
      actorUserId: user.id,
      actorEmail: user.email ?? null,
      organizationId: tenant?.organization.id ?? null,
      metadata: { portal, method: "manual" },
    });
  }

  // The step-up ends with the session (AI Scan alert 71). The cookie is
  // bound to this session id already; dropping it and the database record
  // too means nothing is left to replay.
  if (user && typeof sessionId === "string" && sessionId) {
    await createAdminClient()
      .from("mfa_verified_sessions")
      .delete()
      .eq("session_id", sessionId)
      .eq("user_id", user.id);
  }
  (await cookies()).delete(MFA_COOKIE);

  await supabase.auth.signOut();
}
