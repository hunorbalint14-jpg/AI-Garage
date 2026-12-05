import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { makeXeroClient } from "@/lib/accounting/xero-provider";
import { signOAuthState, oauthBindingCookie } from "@/lib/oauth-state";
import { entitledTo, type OrgBilling } from "@/lib/tenant-plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Step 1 of Xero OAuth — staff (owner/admin) hits this and we redirect
// to Xero's consent screen. State carries the org_id so the callback
// knows which org to persist tokens against.
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.redirect(new URL("/staff/login", request.url));
  }

  const admin = createAdminClient();
  const { data: orgUser } = await admin
    .from("org_users")
    .select("organization_id, role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!orgUser || (orgUser.role !== "owner" && orgUser.role !== "admin")) {
    return NextResponse.redirect(new URL("/staff/settings?accounting=forbidden", request.url));
  }

  // Accounting sync is a Pro-tier feature.
  const { data: orgBilling } = await admin
    .from("organizations")
    .select("tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end")
    .eq("id", orgUser.organization_id)
    .maybeSingle();
  if (!entitledTo((orgBilling ?? { tenant_plan: "starter" }) as OrgBilling, "accounting")) {
    return NextResponse.redirect(new URL("/staff/settings/billing?upgrade=accounting", request.url));
  }

  // Build a signed state token carrying the orgId + userId. The callback
  // lands on the apex domain where the session cookie is invisible — the
  // state token replaces the session check there.
  const { state: stateToken, nonce } = signOAuthState({
    orgId: orgUser.organization_id as string,
    userId: user.id,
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
  return res;
}
