import type { SupabaseClient } from "@supabase/supabase-js";
import { hasVerifiedMfa, isOwnerMfaEnforced } from "@/lib/mfa";
import { hasEnrolmentProof } from "@/lib/webauthn/enrolment-code";

type AdminClient = SupabaseClient;

export const STEP_UP_REQUIRED_MESSAGE = "Confirm it's you with one of your existing passkeys first.";
export const ENROLMENT_CODE_REQUIRED_MESSAGE = "Enter the code we email you to set up your first passkey.";

export type PasskeyChangeCheck = { ok: true } | { ok: false; reason: "step_up" | "enrolment_code" };

// AI Scan alert #43: adding or removing a passkey used to need only a signed-in
// session. A passkey is a sign-in factor in its own right (login/complete mints
// a session from it), so someone holding just the password could add their own
// passkey to a protected account and keep access after a password reset, or
// delete the owner's passkeys until none were left and enrol a "first" one.
//
// Once a user has a passkey, adding another or removing any requires a
// passkey step-up in this session (the session-bound ai_mfa_verified cookie).
//
// A first passkey has nothing to step up with. While owner MFA is enforced it
// needs the code emailed to the account instead (AI Scan alert 72); with
// enforcement off it can still be added from a password session.
//
// Fails closed if the credential count can't be read.
export async function checkPasskeyChange(
  admin: AdminClient,
  who: { userId: string; sessionId: string | null },
): Promise<PasskeyChangeCheck> {
  const { count, error } = await admin
    .from("webauthn_credentials")
    .select("id", { count: "exact", head: true })
    .eq("user_id", who.userId);
  if (error) return { ok: false, reason: "step_up" };

  if ((count ?? 0) === 0) {
    if (!(await isOwnerMfaEnforced())) return { ok: true };
    return (await hasEnrolmentProof(admin, who, Date.now()))
      ? { ok: true }
      : { ok: false, reason: "enrolment_code" };
  }

  return (await hasVerifiedMfa(who.userId, who.sessionId)) ? { ok: true } : { ok: false, reason: "step_up" };
}

// The JSON a route or action returns when the check fails. The flags tell the
// client which prompt to show before retrying.
export function passkeyChangeRefusal(
  check: Extract<PasskeyChangeCheck, { ok: false }>,
): { error: string; stepUpRequired?: true; enrolmentCodeRequired?: true } {
  return check.reason === "enrolment_code"
    ? { error: ENROLMENT_CODE_REQUIRED_MESSAGE, enrolmentCodeRequired: true }
    : { error: STEP_UP_REQUIRED_MESSAGE, stepUpRequired: true };
}
