import { cookies } from "next/headers";
import { MFA_COOKIE, readMfaMarker } from "@/lib/mfa-cookie";
import { MFA_NUDGE_DISMISSED_COOKIE } from "@/lib/mfa-nudge-shared";
import { isFeatureEnabled } from "@/lib/feature-flags";

// Owner/admin MFA enforcement. Passkey step-up is always available to set up;
// hard-blocking is gated behind a switch so we can ship the flow, nudge owners
// to enrol, then turn enforcement on once they have.

// Org-level roles that must complete MFA. Owners + admins + the finance-scoped
// accountant (all have org-wide access worth a step-up). Mirrored in SQL by
// private.mfa_satisfied(), which gates the RLS helpers.
export function mfaAppliesToRole(orgRole: "owner" | "admin" | "accountant" | null): boolean {
  return orgRole === "owner" || orgRole === "admin" || orgRole === "accountant";
}

// Hard block when true; nudge-only when false (default).
//
// The switch is the owner_mfa_enforced feature flag (admin → Feature flags),
// because the database reads the same row: with it on, RLS refuses Data API
// reads from an org-level role whose session hasn't stepped up (AI Scan
// alerts 56, 66). The old OWNER_MFA_ENFORCED env var still turns the app's
// gate on so deploying this can't weaken a deployment that set it, but it
// can't reach RLS: turn the flag on, then remove the env var.
export async function isOwnerMfaEnforced(): Promise<boolean> {
  if (process.env.OWNER_MFA_ENFORCED === "true") return true;
  return isFeatureEnabled("owner_mfa_enforced");
}

// Has this session completed a passkey step-up? Reads the signed
// ai_mfa_verified cookie, which names the user and the Supabase session it was
// issued to (AI Scan alert 71). A session with no id (no session_id claim)
// can't have stepped up.
export async function hasVerifiedMfa(userId: string, sessionId: string | null): Promise<boolean> {
  if (!sessionId) return false;
  const store = await cookies();
  const marker = await readMfaMarker(store.get(MFA_COOKIE)?.value);
  return marker !== null && marker.userId === userId && marker.sessionId === sessionId;
}

// Is this staff member still owed a passkey step-up? True only while
// enforcement is on, for a role it applies to, until the signed MFA cookie
// names this user and session. The staff layout redirects on this, and
// requireStaffContext refuses on it so a password-only session cannot call a
// staff server action or route directly (AI Scan alerts #9, #29).
export async function isMfaPending(ctx: {
  orgRole: "owner" | "admin" | "accountant" | null;
  user: { id: string };
  sessionId: string | null;
}): Promise<boolean> {
  if (!mfaAppliesToRole(ctx.orgRole) || !(await isOwnerMfaEnforced())) return false;
  return !(await hasVerifiedMfa(ctx.user.id, ctx.sessionId));
}

// Has this user dismissed the set-up-a-passkey nudge recently? The cookie is
// set client-side by <MfaNudge> with a MFA_NUDGE_RENAG_DAYS max-age; the value
// is the dismissing user's id so one person's dismissal doesn't hide the banner
// for a colleague on a shared machine. Unsigned on purpose — worst case a
// forged cookie hides a reminder banner.
export async function isMfaNudgeDismissed(userId: string): Promise<boolean> {
  const store = await cookies();
  return store.get(MFA_NUDGE_DISMISSED_COOKIE)?.value === userId;
}
