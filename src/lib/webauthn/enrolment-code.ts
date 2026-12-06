import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

// Emailed one-time code for a user's FIRST passkey while owner MFA is enforced
// (AI Scan alert 72).
//
// A passkey is a sign-in factor of its own, and the first one used to need
// only a signed-in session. With enforcement on, someone holding just the
// password could enrol their own passkey, pass the step-up with it, and keep
// passkey sign-in after the owner changed the password. Now the first passkey
// also needs a code sent to the account's email address: proof of the inbox as
// well as the password.
//
// One live code per user, bound to the session that asked for it, stored only
// as a hash, valid for 10 minutes and 5 guesses. The right code turns the row
// into a proof that lets this session register a passkey for the next 15
// minutes; saving the passkey spends it.
//
// Not a "use server" module.

type AdminClient = SupabaseClient;
export type EnrolmentWho = { userId: string; sessionId: string | null };

export const ENROLMENT_CODE_TTL_MS = 10 * 60 * 1000;
export const ENROLMENT_PROOF_TTL_MS = 15 * 60 * 1000;
export const ENROLMENT_CODE_MAX_ATTEMPTS = 5;

const TABLE = "passkey_enrolment_codes";

function hashCode(userId: string, code: string): string {
  return createHash("sha256").update(`passkey-enrolment:${userId}:${code}`).digest("hex");
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export function generateEnrolmentCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

// Replace any earlier code for this user with a fresh one for this session.
// Returns the code to email, or null if it couldn't be stored.
export async function issueEnrolmentCode(
  admin: AdminClient,
  who: EnrolmentWho,
  nowMs: number,
): Promise<string | null> {
  if (!who.sessionId) return null;
  const code = generateEnrolmentCode();
  const { error: clearError } = await admin.from(TABLE).delete().eq("user_id", who.userId);
  if (clearError) return null;
  const { error } = await admin.from(TABLE).insert({
    user_id: who.userId,
    session_id: who.sessionId,
    code_hash: hashCode(who.userId, code),
    expires_at: new Date(nowMs + ENROLMENT_CODE_TTL_MS).toISOString(),
    attempts: 0,
    verified_at: null,
  });
  return error ? null : code;
}

export type VerifyEnrolmentResult = { ok: true } | { ok: false; error: string };

type CodeRow = {
  session_id: string;
  code_hash: string;
  expires_at: string;
  attempts: number;
  verified_at: string | null;
};

export async function verifyEnrolmentCode(
  admin: AdminClient,
  who: EnrolmentWho,
  rawCode: string,
  nowMs: number,
): Promise<VerifyEnrolmentResult> {
  const code = rawCode.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "Enter the 6-digit code from the email." };
  if (!who.sessionId) return { ok: false, error: "Sign in again to continue." };

  const { data, error } = await admin
    .from(TABLE)
    .select("session_id, code_hash, expires_at, attempts, verified_at")
    .eq("user_id", who.userId)
    .maybeSingle();
  const row = data as CodeRow | null;
  if (error || !row || row.session_id !== who.sessionId) {
    return { ok: false, error: "No code is waiting for this sign-in. Send a new one." };
  }
  if (Date.parse(row.expires_at) <= nowMs) {
    return { ok: false, error: "That code has expired. Send a new one." };
  }
  if (row.attempts >= ENROLMENT_CODE_MAX_ATTEMPTS) {
    return { ok: false, error: "Too many wrong codes. Send a new one." };
  }

  // Take a guess before checking it. The update only lands while attempts is
  // still the value just read, so parallel guesses can't share one count.
  const { data: claimed } = await admin
    .from(TABLE)
    .update({ attempts: row.attempts + 1 })
    .eq("user_id", who.userId)
    .eq("session_id", who.sessionId)
    .eq("code_hash", row.code_hash)
    .eq("attempts", row.attempts)
    .select("user_id");
  if (!claimed || (claimed as unknown[]).length === 0) {
    return { ok: false, error: "Couldn't check that code. Please try again." };
  }

  if (!sameHash(hashCode(who.userId, code), row.code_hash)) {
    return { ok: false, error: "That code isn't right." };
  }

  const { data: verified } = await admin
    .from(TABLE)
    .update({ verified_at: new Date(nowMs).toISOString() })
    .eq("user_id", who.userId)
    .eq("session_id", who.sessionId)
    .eq("code_hash", row.code_hash)
    .select("user_id");
  if (!verified || (verified as unknown[]).length === 0) {
    return { ok: false, error: "Couldn't check that code. Please try again." };
  }
  return { ok: true };
}

// Has this session entered the right code recently enough to add a first
// passkey? Fails closed on a read error.
export async function hasEnrolmentProof(admin: AdminClient, who: EnrolmentWho, nowMs: number): Promise<boolean> {
  if (!who.sessionId) return false;
  const { data, error } = await admin
    .from(TABLE)
    .select("session_id, verified_at")
    .eq("user_id", who.userId)
    .eq("session_id", who.sessionId)
    .maybeSingle();
  if (error || !data) return false;
  const verifiedAt = (data as { verified_at: string | null }).verified_at;
  if (!verifiedAt) return false;
  return nowMs - Date.parse(verifiedAt) <= ENROLMENT_PROOF_TTL_MS;
}

// Called once the passkey is saved: the proof is good for one passkey.
export async function spendEnrolmentProof(admin: AdminClient, userId: string): Promise<void> {
  await admin.from(TABLE).delete().eq("user_id", userId);
}
