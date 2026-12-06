// HMAC-signs the per-session MFA-verified marker (`ai_mfa_verified`). The value
// binds the user id AND the Supabase session id (the access token's session_id
// claim), and carries a timestamp so it expires after 12h (the session cap).
//
// Binding the session matters (AI Scan alert 71): a marker that named only the
// user outlived sign-out, so signing back in on the same browser with just the
// password skipped the step-up, and a copied marker worked with any other
// session of that user. A new sign-in is a new session id, so an old marker no
// longer matches.
//
// Uses Web Crypto (not node:crypto) so it works in the Edge runtime too. A
// tampered / legacy / expired value reads back as null.
//
// Mirrors src/lib/session-cookie.ts.

const enc = new TextEncoder();
const MAX_MFA_MS = 12 * 60 * 60 * 1000; // 12 hours

export const MFA_COOKIE = "ai_mfa_verified";

export type MfaMarker = { userId: string; sessionId: string };

function secret(): string {
  return process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function ctEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sign(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(payload)));
}

// Prefix so this payload can never collide with an older two-part marker
// (`userId|ts`) signed with the same key.
const VERSION = "v2";

export async function makeMfaValue(userId: string, sessionId: string, nowMs: number): Promise<string> {
  // userId and sessionId are uuids (no '|'); ts is digits.
  if (!userId || !sessionId || userId.includes("|") || sessionId.includes("|")) {
    throw new Error("makeMfaValue: user id and session id are required");
  }
  const payload = `${VERSION}|${userId}|${sessionId}|${nowMs}`;
  return `${payload}.${await sign(payload)}`;
}

// Returns the user and session the cookie was issued to when it is present,
// validly signed and not older than the 12h cap; null otherwise.
export async function readMfaMarker(raw: string | undefined | null): Promise<MfaMarker | null> {
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!ctEqual(sig, await sign(payload))) return null;

  const parts = payload.split("|");
  if (parts.length !== 4 || parts[0] !== VERSION) return null;
  const [, userId, sessionId, tsRaw] = parts;
  if (!userId || !sessionId) return null;
  const ts = /^\d+$/.test(tsRaw) ? parseInt(tsRaw, 10) : NaN;
  if (!Number.isFinite(ts) || Date.now() - ts > MAX_MFA_MS) return null;
  return { userId, sessionId };
}
