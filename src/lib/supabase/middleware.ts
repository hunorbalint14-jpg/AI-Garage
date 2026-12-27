import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { MAX_SESSION_MS, SESSION_EXPIRES_COOKIE, sessionStartedAt } from "@/lib/session-limit";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

// Request headers the proxy sets for the app to trust (tenant, admin host,
// path). A client can send its own copies, and the proxy only sets each one
// when its condition matches, so every incoming copy is dropped first: only
// the proxy's values reach the app (AI Scan alert #63).
export const INTERNAL_REQUEST_HEADERS = ["x-tenant-slug", "x-platform-host", "x-pathname"] as const;

export async function updateSession(
  request: NextRequest,
  extraRequestHeaders?: Record<string, string>,
) {
  const buildForwardHeaders = () => {
    const h = new Headers(request.headers);
    for (const name of INTERNAL_REQUEST_HEADERS) h.delete(name);
    if (extraRequestHeaders) {
      for (const [k, v] of Object.entries(extraRequestHeaders)) {
        h.set(k, v);
      }
    }
    return h;
  };

  let supabaseResponse = NextResponse.next({
    request: { headers: buildForwardHeaders() },
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({
            request: { headers: buildForwardHeaders() },
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Verify the session via getClaims() — local JWT (JWKS) verification, no Auth
  // network round-trip per request when the project uses asymmetric signing keys
  // (falls back to a network check on legacy HS256). We only need id, email and
  // sign-in time for the timeout + audit below, all standard claims.
  let user: { id: string; email?: string | null; startedAt: number | null } | null = null;
  try {
    const { data } = await supabase.auth.getClaims();
    const claims = data?.claims;
    if (claims?.sub) user = { id: claims.sub, email: claims.email ?? null, startedAt: sessionStartedAt(claims.amr) };
  } catch {
    // Invalid/expired session — let routes handle redirect to login
  }

  // 12-hour absolute session timeout, counted from the sign-in time in the
  // verified token. No sign-in time counts as expired.
  if (user) {
    const now = Date.now();
    const expiresAt = (user.startedAt ?? 0) + MAX_SESSION_MS;
    if (now <= expiresAt) {
      // Readable by the page so an open tab can sign itself out (SessionTimeout).
      // Display only: the check above never reads it back.
      if (request.cookies.get(SESSION_EXPIRES_COOKIE)?.value !== String(expiresAt)) {
        supabaseResponse.cookies.set(SESSION_EXPIRES_COOKIE, String(expiresAt), {
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: Math.ceil((expiresAt - now) / 1000),
        });
      }
    } else {
      // Session expired — log the auto-logout, then sign out + redirect to login.
      const pathname = request.nextUrl.pathname;
      const isApi = pathname.startsWith("/api/");
      const isStaff = pathname.startsWith("/staff");

      try {
        // Resolve org from the tenant slug the proxy set (never a client
        // copy of the header). The subdomain is the organisation's slug.
        const tenantSlug = extraRequestHeaders?.["x-tenant-slug"] ?? null;
        let organizationId: string | null = null;
        if (tenantSlug) {
          const admin = createAdminClient();
          const { data: org } = await admin
            .from("organizations")
            .select("id")
            .eq("slug", tenantSlug)
            .maybeSingle();
          organizationId = (org as { id: string } | null)?.id ?? null;
        }
        await logAudit({
          action: "auth.logout",
          actorUserId: user.id,
          actorEmail: user.email ?? null,
          organizationId,
          metadata: {
            portal: isStaff ? "staff" : "customer",
            method: "auto",
            reason: "session_timeout",
          },
          ipAddress:
            request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
            request.headers.get("x-real-ip") ??
            null,
          userAgent: request.headers.get("user-agent") ?? null,
        });
      } catch {
        // Never let audit failure break the session-expiry flow
      }

      try {
        await supabase.auth.signOut();
      } catch {
        // Ignore
      }
      if (isApi) {
        const res = NextResponse.json(
          { error: "Session expired. Please sign in again." },
          { status: 401 },
        );
        res.cookies.delete(SESSION_EXPIRES_COOKIE);
        for (const c of request.cookies.getAll()) {
          if (c.name.startsWith("sb-")) res.cookies.delete(c.name);
        }
        return res;
      }
      const loginPath = isStaff ? "/staff/login" : "/login";
      const redirectUrl = new URL(loginPath, request.url);
      redirectUrl.searchParams.set("expired", "1");
      const res = NextResponse.redirect(redirectUrl);
      res.cookies.delete(SESSION_EXPIRES_COOKIE);
      for (const c of request.cookies.getAll()) {
        if (c.name.startsWith("sb-")) res.cookies.delete(c.name);
      }
      return res;
    }
  } else {
    // No user — make sure a stale expiry cookie is cleared
    if (request.cookies.get(SESSION_EXPIRES_COOKIE)) {
      supabaseResponse.cookies.delete(SESSION_EXPIRES_COOKIE);
    }
  }

  return supabaseResponse;
}
