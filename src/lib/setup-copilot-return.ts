import { NextResponse, type NextRequest } from "next/server";
import { rootCookieDomain } from "@/lib/oauth-state";

// Bring the owner back to the setup chat after a hand-off.
//
// Stripe onboarding and the accounting sign-ins end on our return/callback
// routes, which normally send the owner to Settings. When the flow was started
// from the setup copilot, a short-lived cookie holding the tenant slug asks
// those routes to send them to /staff/onboarding instead, where the page
// checks what actually changed and the chat carries on.
//
// The cookie only picks the landing page: the onboarding page re-reads the
// real Stripe and accounting state rather than trusting anything in the URL.
// It sits on the root domain under /api because the accounting providers call
// back on the apex while the chat runs on the tenant subdomain.

export const SETUP_RETURN_COOKIE = "ai_setup_return";
const TTL_SECONDS = 60 * 60; // Stripe's forms can take a while
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function setupReturnCookie(slug: string, env: Record<string, string | undefined> = process.env) {
  return {
    name: SETUP_RETURN_COOKIE,
    value: slug,
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/api",
    maxAge: TTL_SECONDS,
    domain: rootCookieDomain(env),
  };
}

/** Same name, path and domain as the setter, so the browser drops it. */
export function clearedSetupReturnCookie(env: Record<string, string | undefined> = process.env) {
  return { ...setupReturnCookie("", env), maxAge: 0 };
}

/** The hand-off result, kept only when it's a short code like "connected" or "no-tenants". */
function resultCode(location: URL): string | null {
  const v = location.searchParams.get("accounting") ?? location.searchParams.get("stripe");
  return v && /^[a-z-]{1,30}$/.test(v) ? v : null;
}

/**
 * Where a hand-off route should send the owner: the setup chat when the flow
 * came from it, otherwise wherever the route was already going. Only
 * redirects to Settings are taken over, so an onward hop (a fresh Stripe link,
 * the billing upgrade page) is left alone.
 */
export function setupReturnTarget(request: NextRequest, location: string, handoff: "stripe" | "accounting"): string | null {
  const slug = request.cookies.get(SETUP_RETURN_COOKIE)?.value;
  if (!slug || !SLUG_RE.test(slug)) return null;
  let to: URL;
  try {
    to = new URL(location, request.url);
  } catch {
    return null;
  }
  if (to.pathname !== "/staff/settings") return null;
  const code = resultCode(to);
  const params = new URLSearchParams({ handoff });
  if (code) params.set("result", code);
  // The chat lives on the tenant subdomain (the accounting callbacks run on the
  // apex). Same origin rule as those callbacks use for their Settings redirect.
  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? new URL(request.url).host;
  const protocol = rootDomain.includes("localtest") || rootDomain.includes("localhost") ? "http" : "https";
  return `${protocol}://${slug}.${rootDomain}/staff/onboarding?${params.toString()}`;
}

/**
 * Wrap a hand-off route: if it redirects to Settings and the flow started in
 * the setup chat, redirect to the chat instead and drop the cookie.
 */
export function withSetupReturn(
  handoff: "stripe" | "accounting",
  handler: (request: NextRequest) => Promise<Response>,
): (request: NextRequest) => Promise<Response> {
  return async (request) => {
    const res = await handler(request);
    const location = res.headers.get("location");
    if (!location) return res;
    const target = setupReturnTarget(request, location, handoff);
    if (!target) return res;
    const out = NextResponse.redirect(target);
    // Carry over anything the route set (e.g. clearing the OAuth binding).
    for (const c of res.headers.getSetCookie?.() ?? []) out.headers.append("set-cookie", c);
    out.cookies.set(clearedSetupReturnCookie());
    return out;
  };
}
