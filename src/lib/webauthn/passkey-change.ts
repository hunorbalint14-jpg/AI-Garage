import type { SupabaseClient } from "@supabase/supabase-js";
import { hasVerifiedMfa } from "@/lib/mfa";

type AdminClient = SupabaseClient;

export const STEP_UP_REQUIRED_MESSAGE = "Confirm it's you with one of your existing passkeys first.";

// AI Scan alert #43: adding or removing a passkey used to need only a signed-in
// session. A passkey is a sign-in factor in its own right (login/complete mints
// a session from it), so someone holding just the password could add their own
// passkey to a protected account and keep access after a password reset, or
// delete the owner's passkeys until none were left and enrol a "first" one.
//
// A user's first passkey can still be added from a password session (there is
// nothing to step up with yet). Once a user has one, adding another or removing
// any requires a passkey step-up this session (the signed ai_mfa_verified
// cookie). Fails closed if the credential count can't be read.
export async function mayChangePasskeys(admin: AdminClient, userId: string): Promise<boolean> {
  const { count, error } = await admin
    .from("webauthn_credentials")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  if (error) return false;
  if ((count ?? 0) === 0) return true;
  return hasVerifiedMfa(userId);
}
