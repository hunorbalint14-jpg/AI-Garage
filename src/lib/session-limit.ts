export const MAX_SESSION_MS = 12 * 60 * 60 * 1000;
export const SESSION_EXPIRES_COOKIE = "ai_session_expires_at";

/** When the person signed in, in ms, from a verified token's `amr` claim. A
 *  token refresh keeps the original time; a later step-up only adds an entry. */
export function sessionStartedAt(amr: unknown): number | null {
  if (!Array.isArray(amr)) return null;
  const times = amr.map((a) => a?.timestamp).filter((t): t is number => typeof t === "number");
  return times.length ? Math.min(...times) * 1000 : null;
}
