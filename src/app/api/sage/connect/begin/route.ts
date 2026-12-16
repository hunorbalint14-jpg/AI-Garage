import { NextResponse, type NextRequest } from "next/server";
import { setupReturnCookie, clearedSetupReturnCookie } from "@/lib/setup-copilot-return";
import { requireOrgAdminForRoute } from "@/lib/org-admin-route";
import { sageAuthUrl } from "@/lib/accounting/sage-provider";
import { signOAuthState, oauthBindingCookie } from "@/lib/oauth-state";
import { entitledTo } from "@/lib/tenant-plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Step 1 of Sage OAuth — staff (owner/admin) hits this and we redirect
// to Sage's consent screen. Same signed-state pattern as the Xero and
// QuickBooks flows: the callback lands on the apex domain where the
// session cookie is invisible, so the state token is the trust anchor.
export async function GET(request: NextRequest) {
  // Signed in, passkey step-up done if owed, owner/admin of THIS tenant
  // (AI Scan alert #67; see requireOrgAdminForRoute).
  const ctx = await requireOrgAdminForRoute();
  if (!ctx) {
    return NextResponse.redirect(new URL("/staff/settings?accounting=forbidden", request.url));
  }

  // Accounting sync is a Pro-tier feature.
  if (!entitledTo(ctx.tenantBilling, "accounting")) {
    return NextResponse.redirect(new URL("/staff/settings/billing?upgrade=accounting", request.url));
  }

  const { state: stateToken, nonce } = signOAuthState({
    orgId: ctx.organization.id,
    userId: ctx.user.id,
  });
  // Bind this flow to this browser; the callback requires the cookie
  // (AI Scan alert #35, see oauthBindingCookie).
  const res = NextResponse.redirect(sageAuthUrl(stateToken));
  res.cookies.set(oauthBindingCookie(nonce));
  // Opened from the setup chat: send the owner back there afterwards.
  // Otherwise drop any earlier chat's marker so this one ends in Settings.
  res.cookies.set(
    request.nextUrl.searchParams.get("from") === "setup"
      ? setupReturnCookie(ctx.organization.slug)
      : clearedSetupReturnCookie(),
  );
  return res;
}
