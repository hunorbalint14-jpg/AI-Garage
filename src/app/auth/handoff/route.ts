import { type NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeInternalPath } from "@/lib/safe-redirect";
import { settleUnverifiedPassword } from "@/lib/unverified-password";

// Redeem a one-time email-link token on THIS subdomain. Called with
// ?token_hash=...&next=/staff[&type=signup]:
//   - cross-subdomain staff sign-in (the user authenticated on the root domain);
//   - email confirmation for new owners and customers, where verifying the
//     token also confirms the address (see lib/email-confirmation).
// verifyOtp sets the auth cookies here, then we redirect to `next`.
//
// &intent=confirm marks the confirmation email sent straight after
// registering: only that link keeps a password set before the address was
// confirmed. Any other link replaces it (AI Scan alerts #60, #65).

// Only the token types we mint. "signup" is what Supabase may issue for an
// unconfirmed account; anything else falls back to magiclink.
const ALLOWED_TYPES = new Set(["magiclink", "signup"] as const);
type HandoffType = "magiclink" | "signup";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const next = safeInternalPath(searchParams.get("next"), "/staff");
  const rawType = searchParams.get("type") ?? "magiclink";
  const type: HandoffType = ALLOWED_TYPES.has(rawType as HandoffType) ? (rawType as HandoffType) : "magiclink";
  // Send a failure back to the sign-in page for the portal they were heading to.
  const loginPath = next.startsWith("/staff") ? "/staff/login" : "/login";

  if (!tokenHash) {
    return NextResponse.redirect(`${origin}${loginPath}?error=missing-token`);
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });

  if (error) {
    return NextResponse.redirect(
      `${origin}${loginPath}?error=handoff-failed&reason=${encodeURIComponent(error.message)}`,
    );
  }

  const keep = searchParams.get("intent") === "confirm";
  if (!(await settleUnverifiedPassword(data.user, { keep }))) {
    await supabase.auth.signOut();
    return NextResponse.redirect(`${origin}${loginPath}?error=handoff-failed`);
  }

  return NextResponse.redirect(`${origin}${next}`);
}
