import { NextResponse, type NextRequest } from "next/server";
import { setupReturnCookie, clearedSetupReturnCookie } from "@/lib/setup-copilot-return";
import { requireOrgAdminForRoute } from "@/lib/org-admin-route";
import { makeXeroClient } from "@/lib/accounting/xero-provider";
import { signOAuthState, oauthBindingCookie } from "@/lib/oauth-state";
import { entitledTo } from "@/lib/tenant-plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Step 1 of Xero OAuth — staff (owner/admin) hits this and we redirect
// to Xero's consent screen. State carries the org_id so the callback
// knows which org to persist tokens against.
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

  // Build a signed state token carrying the orgId + userId. The callback
  // lands on the apex domain where the session cookie is invisible — the
  // state token replaces the session check there.
  const { state: stateToken, nonce } = signOAuthState({
    orgId: ctx.organization.id,
    userId: ctx.user.id,
  });
  // Construct the XeroClient with our signed token as `state`. xero-node
  // uses it verbatim when it builds the consent URL and later checks the
  // returned state matches on apiCallback().
  const client = makeXeroClient(stateToken);
  const consentUrl = await client.buildConsentUrl();

  // Bind this flow to this browser; the callback requires the cookie
  // (AI Scan alert #35, see oauthBindingCookie).
  const res = NextResponse.redirect(consentUrl);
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
