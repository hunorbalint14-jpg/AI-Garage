import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { makeSessionStartValue, readSessionStart } from "@/lib/session-cookie";
import { logAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

const SESSION_STARTED_COOKIE = "ai_session_started_at";
const MAX_SESSION_MS = 12 * 60 * 60 * 1000; // 12 hours (absolute cap)
// The start-stamp cookie must OUTLIVE the window it guards. If its maxAge
// equalled MAX_SESSION_MS the cookie self-deleted at exactly the cap, so the
// next request (no cookie) re-stamped a fresh window instead of expiring —
// degrading the absolute cap into an unbounded rolling timeout. A longer TTL
// keeps the cookie present past the cap so the expiry branch below actually
// fires. GoTrue's [auth.sessions] timebox is the server-authoritative backstop.
const SESSION_COOKIE_MAX_AGE_S = 7 * 24 * 60 * 60; // 7 days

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
  // (falls back to a network check on legacy HS256). We only need id + email for
  // the timeout + audit below, both of which are standard claims.
  let user: { id: string; email?: string | null } | null = null;
  try {
    const { data } = await supabase.auth.getClaims();
    const claims = data?.claims;
    if (claims?.sub) user = { id: claims.sub, email: claims.email ?? null };
  } catch {
    // Invalid/expired session — let routes handle redirect to login
  }

  // 12-hour absolute session timeout
  if (user) {
    const startedRaw = request.cookies.get(SESSION_STARTED_COOKIE)?.value;
    const now = Date.now();
    if (!startedRaw) {
      // First request after sign-in — stamp the (signed) session start
      supabaseResponse.cookies.set(
        SESSION_STARTED_COOKIE,
        await makeSessionStartValue(now),
        {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: SESSION_COOKIE_MAX_AGE_S,
        },
      );
    } else {
      // A present-but-unsigned/tampered value reads back as null — treat it
      // the same as an expired session rather than trusting the timestamp.
      const startedAt = await readSessionStart(startedRaw);
      if (startedAt === null || now - startedAt > MAX_SESSION_MS) {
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
          res.cookies.delete(SESSION_STARTED_COOKIE);
          for (const c of request.cookies.getAll()) {
            if (c.name.startsWith("sb-")) res.cookies.delete(c.name);
          }
          return res;
        }
        const loginPath = isStaff ? "/staff/login" : "/login";
        const redirectUrl = new URL(loginPath, request.url);
        redirectUrl.searchParams.set("expired", "1");
        const res = NextResponse.redirect(redirectUrl);
        res.cookies.delete(SESSION_STARTED_COOKIE);
        for (const c of request.cookies.getAll()) {
          if (c.name.startsWith("sb-")) res.cookies.delete(c.name);
        }
        return res;
      }
    }
  } else {
    // No user — make sure stale start cookie is cleared
    if (request.cookies.get(SESSION_STARTED_COOKIE)) {
      supabaseResponse.cookies.delete(SESSION_STARTED_COOKIE);
    }
  }

  return supabaseResponse;
}
