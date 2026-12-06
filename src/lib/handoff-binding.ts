import { createHash, timingSafeEqual } from "node:crypto";

// Login-CSRF protection for /auth/handoff (AI Scan alert #69).
//
// A handoff link signs in whoever opens it, as the account it was minted for.
// An attacker could mint one for their OWN account (sign in, but don't follow
// the redirect) and send it to a victim, whose browser would then be signed in
// as the attacker. Two cases:
//
//   - Same-browser redirects (staff sign-in on the root domain, passkey
//     sign-in, platform admin "open portal"): the browser that asked for the
//     link gets this cookie, shared with the tenant subdomains. /auth/handoff
//     redeems at once only when the cookie matches the link.
//   - Anything else (emailed confirmation links, a link from someone else):
//     /auth/handoff shows which account the link signs in to and redeems only
//     on a same-origin POST from that page.
//
// Not a "use server" module.

export const HANDOFF_BIND_COOKIE = "ai_handoff_bind";
const MAX_AGE_SECONDS = 120;

function rootHost(): string {
  const root = process.env.ROOT_DOMAIN ?? process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localtest.me:3000";
  return root.split(":")[0];
}

function bindingValue(tokenHash: string): string {
  return createHash("sha256").update(`handoff:${tokenHash}`).digest("hex");
}

/** The cookie that marks this browser as the one a handoff was minted for. */
export function handoffBindingCookie(tokenHash: string) {
  return {
    name: HANDOFF_BIND_COOKIE,
    value: bindingValue(tokenHash),
    options: {
      // Shared with the tenant and admin subdomains the redirect lands on.
      domain: rootHost(),
      path: "/auth/handoff",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      maxAge: MAX_AGE_SECONDS,
    },
  };
}

export function isBoundHandoff(cookieValue: string | undefined, tokenHash: string): boolean {
  if (!cookieValue) return false;
  const expected = Buffer.from(bindingValue(tokenHash));
  const actual = Buffer.from(cookieValue);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
