import { NextResponse, type NextRequest } from "next/server";
import { withSetupReturn } from "@/lib/setup-copilot-return";
import { createAdminClient } from "@/lib/supabase/admin";
import { makeXeroClient } from "@/lib/accounting/xero-provider";
import { saveAccountingConnection } from "@/lib/accounting/connection";
import { verifyOAuthState, OAUTH_BINDING_COOKIE } from "@/lib/oauth-state";
import { logAudit } from "@/lib/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Step 2 of Xero OAuth. Xero redirects here on the apex domain with
// ?code=...&state=<signed-token>. The state token carries the orgId +
// userId that started the flow on a tenant subdomain — we don't have
// the user's session cookie here because cookies are host-scoped, so
// the signed state is the trust anchor instead.
async function handle(request: NextRequest) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const errParam = url.searchParams.get("error");
  if (errParam) {
    return NextResponse.redirect(
      new URL(`/staff/settings?accounting=error&reason=${encodeURIComponent(errParam)}`, request.url),
    );
  }
  if (!state) {
    return NextResponse.redirect(new URL("/staff/settings?accounting=no-state", request.url));
  }

  const verified = verifyOAuthState(state, request.cookies.get(OAUTH_BINDING_COOKIE)?.value);
  if (!verified.ok) {
    console.error("[xero/callback] invalid state", { reason: verified.reason });
    return NextResponse.redirect(
      new URL(`/staff/settings?accounting=bad-state&reason=${verified.reason}`, request.url),
    );
  }

  const admin = createAdminClient();

  // Re-verify owner/admin membership against the org from the signed state.
  const { data: orgUser } = await admin
    .from("org_users")
    .select("organization_id, role")
    .eq("user_id", verified.userId)
    .eq("organization_id", verified.orgId)
    .maybeSingle();
  if (!orgUser || (orgUser.role !== "owner" && orgUser.role !== "admin")) {
    return NextResponse.redirect(new URL("/staff/settings?accounting=forbidden", request.url));
  }

  // Resolve email for the audit log. Apex callback has no session
  // context — fetch from auth.users via the admin client.
  let actorEmail: string | null = null;
  try {
    const { data: authUser } = await admin.auth.admin.getUserById(verified.userId);
    actorEmail = authUser.user?.email ?? null;
  } catch (err) {
    console.error("[xero/callback] getUserById failed", err);
  }

  // Pass the URL state to the SDK so its internal state-mismatch check
  // sees the same value we sent — otherwise xero-node throws RPError
  // "state mismatch" before we even read the verified payload.
  const client = makeXeroClient(state);
  try {
    const tokenSet = await client.apiCallback(request.url);
    await client.updateTenants();
    const tenant = client.tenants[0];
    if (!tenant) {
      return NextResponse.redirect(
        new URL("/staff/settings?accounting=no-tenants", request.url),
      );
    }
    if (!tokenSet.access_token || !tokenSet.refresh_token) {
      return NextResponse.redirect(
        new URL("/staff/settings?accounting=exchange-failed", request.url),
      );
    }

    const expiresAt = new Date(
      (tokenSet.expires_at ?? Math.floor(Date.now() / 1000) + 1800) * 1000,
    ).toISOString();

    await saveAccountingConnection({
      organizationId: verified.orgId,
      provider: "xero",
      externalId: tenant.tenantId,
      displayName: tenant.tenantName ?? null,
      accessToken: tokenSet.access_token,
      refreshToken: tokenSet.refresh_token,
      tokenExpiresAt: expiresAt,
      connectedBy: verified.userId,
    });

    await logAudit({
      organizationId: verified.orgId,
      actorUserId: verified.userId,
      actorEmail,
      action: "accounting.connect_complete",
      entityType: "accounting_connection",
      entityId: tenant.tenantId,
      metadata: { provider: "xero", tenantName: tenant.tenantName },
    });
  } catch (err) {
    console.error("[xero/callback] exchange failed", err);
    return NextResponse.redirect(
      new URL("/staff/settings?accounting=exchange-failed", request.url),
    );
  }

  // Send the user back to their tenant settings page, not the apex —
  // the tenant subdomain is the organization slug.
  const { data: org } = await admin
    .from("organizations")
    .select("slug")
    .eq("id", verified.orgId)
    .maybeSingle();
  const rootDomain =
    process.env.NEXT_PUBLIC_ROOT_DOMAIN ??
    request.headers.get("host") ??
    "ai-garage.co.uk";
  const protocol = rootDomain.includes("localtest") ? "http" : "https";
  const target = org?.slug
    ? `${protocol}://${org.slug}.${rootDomain}/staff/settings?tab=integrations&accounting=connected`
    : new URL("/staff/settings?tab=integrations&accounting=connected", request.url).toString();
  return NextResponse.redirect(target);
}

// Started from the setup chat? Land back in it instead of Settings.
export const GET = withSetupReturn("accounting", handle);
