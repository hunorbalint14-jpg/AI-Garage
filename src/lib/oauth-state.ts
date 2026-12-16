import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Stateless OAuth state-param signer/verifier. Lets us identify the user
// + org that initiated an OAuth flow in the callback handler without
// relying on a session cookie — necessary because callbacks land on the
// apex domain but user sessions live on tenant subdomains.
//
// State format: <payloadB64>.<sigB64>
//   payload = JSON { orgId, userId, exp (unix seconds), nonce }
//   sig     = HMAC-SHA256(payload, secret)

const STATE_TTL_SECONDS = 10 * 60; // 10 min — Xero consent screen rarely takes longer

function secret(): Buffer {
  const raw = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!raw) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY missing — required to sign OAuth state.",
    );
  }
  // Hash to a fixed-size key.
  return Buffer.from(raw, "utf8");
}

function b64urlEncode(buf: Buffer | string): string {
  const b = typeof buf === "string" ? Buffer.from(buf, "utf8") : buf;
  return b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Buffer {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64");
}

// ── Browser binding (login-CSRF protection, AI Scan alert #35) ─────────────
// A signed state proves WHO started the flow, not WHICH BROWSER is finishing
// it. Without a binding, an owner could start a connect flow for their own org
// and send the consent URL to another garage's accounting user; if that user
// approved it, their Xero/QuickBooks/Sage company was linked to the attacker's
// org. The state's nonce is therefore also set in an httpOnly cookie by the
// begin route, and the callback requires the two to match. The cookie is set
// on the root domain because begin runs on a tenant subdomain and the
// provider calls back on the apex; SameSite=Lax still sends it on that
// top-level redirect.
export const OAUTH_BINDING_COOKIE = "ai_oauth_bind";

export function rootCookieDomain(env: Record<string, string | undefined> = process.env): string | undefined {
  const host = (env.NEXT_PUBLIC_ROOT_DOMAIN ?? "").split(":")[0].trim().toLowerCase();
  if (!host || host === "localhost" || /^[\d.]+$/.test(host)) return undefined; // host-only cookie
  return host;
}

export function oauthBindingCookie(nonce: string, env: Record<string, string | undefined> = process.env) {
  return {
    name: OAUTH_BINDING_COOKIE,
    value: nonce,
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/api",
    maxAge: STATE_TTL_SECONDS,
    domain: rootCookieDomain(env),
  };
}

export function signOAuthState(args: { orgId: string; userId: string }): { state: string; nonce: string } {
  const nonce = randomBytes(16).toString("hex");
  const payload = {
    orgId: args.orgId,
    userId: args.userId,
    exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
    nonce,
  };
  const payloadB64 = b64urlEncode(JSON.stringify(payload));
  const sig = createHmac("sha256", secret()).update(payloadB64).digest();
  return { state: `${payloadB64}.${b64urlEncode(sig)}`, nonce };
}

export type VerifiedOAuthState =
  | { ok: true; orgId: string; userId: string }
  | { ok: false; reason: "malformed" | "bad-sig" | "expired" | "unbound" };

// `boundNonce` is the OAUTH_BINDING_COOKIE value from the callback request.
export function verifyOAuthState(state: string, boundNonce: string | null | undefined): VerifiedOAuthState {
  const parts = state.split(".");
  if (parts.length !== 2) return { ok: false, reason: "malformed" };
  const [payloadB64, sigB64] = parts;
  const expectedSig = createHmac("sha256", secret()).update(payloadB64).digest();
  const providedSig = b64urlDecode(sigB64);
  if (
    expectedSig.length !== providedSig.length ||
    !timingSafeEqual(expectedSig, providedSig)
  ) {
    return { ok: false, reason: "bad-sig" };
  }
  let payload: { orgId: string; userId: string; exp: number; nonce?: string };
  try {
    payload = JSON.parse(b64urlDecode(payloadB64).toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!payload.orgId || !payload.userId || !payload.exp || !payload.nonce) {
    return { ok: false, reason: "malformed" };
  }
  if (payload.exp < Math.floor(Date.now() / 1000)) {
    return { ok: false, reason: "expired" };
  }
  // Must be finished in the browser that started it (see oauthBindingCookie).
  const expected = Buffer.from(payload.nonce, "utf8");
  const presented = Buffer.from(boundNonce ?? "", "utf8");
  if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) {
    return { ok: false, reason: "unbound" };
  }
  return { ok: true, orgId: payload.orgId, userId: payload.userId };
}
