import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

// Server-side, single-use WebAuthn challenges (AI Scan alert #30).
//
// The challenge used to live only in this cookie, unsigned and never consumed
// server-side, so a captured assertion could be replayed by putting its
// challenge back in the cookie. Now the challenge is stored in
// public.webauthn_challenges and the cookie carries only the row id.
// consumeChallenge deletes the row as it reads it, so each challenge verifies
// at most once, only for the flow (and user) it was issued for, and never
// after its server-side expiry.

const COOKIE = "webauthn_challenge";
const TTL_SECONDS = 5 * 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ChallengePurpose = "register" | "login" | "stepup";

type Binding = {
  purpose: ChallengePurpose;
  /** The signed-in user for register / stepup; omit for login. */
  userId?: string | null;
};

export async function setChallenge(challenge: string, binding: Binding): Promise<void> {
  const admin = createAdminClient();
  // Best-effort prune of expired rows; never blocks issuing a challenge.
  const { error: pruneErr } = await admin
    .from("webauthn_challenges")
    .delete()
    .lt("expires_at", new Date().toISOString());
  if (pruneErr) console.error("[webauthn] challenge prune failed", pruneErr.message);

  const { data, error } = await admin
    .from("webauthn_challenges")
    .insert({
      challenge,
      purpose: binding.purpose,
      user_id: binding.userId ?? null,
      expires_at: new Date(Date.now() + TTL_SECONDS * 1000).toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(`[webauthn] could not store challenge: ${error?.message ?? "no row"}`);

  const store = await cookies();
  store.set(COOKIE, (data as { id: string }).id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: TTL_SECONDS,
  });
}

// Returns the expected challenge for this flow and removes it, or null when it
// is missing, already used, issued for another flow or user, or expired. The
// cookie is cleared either way.
export async function consumeChallenge(binding: Binding): Promise<string | null> {
  const store = await cookies();
  const id = store.get(COOKIE)?.value;
  store.delete(COOKIE);
  if (!id || !UUID_RE.test(id)) return null;

  const admin = createAdminClient();
  let query = admin.from("webauthn_challenges").delete().eq("id", id).eq("purpose", binding.purpose);
  query = binding.userId ? query.eq("user_id", binding.userId) : query.is("user_id", null);
  const { data, error } = await query.select("challenge, expires_at").maybeSingle();
  if (error) {
    console.error("[webauthn] challenge consume failed", error.message);
    return null;
  }
  const row = data as { challenge: string; expires_at: string } | null;
  if (!row || new Date(row.expires_at).getTime() <= Date.now()) return null;
  return row.challenge;
}
