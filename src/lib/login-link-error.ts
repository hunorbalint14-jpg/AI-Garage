// What the sign-in pages say when an emailed link sent the visitor back to them
// (?error=... from /auth/callback and /auth/handoff). Only codes we emit: the
// URL's own text is never shown.
const LINK_ERRORS = new Set(["auth-callback-failed", "handoff-failed", "missing-token"]);

export function loginLinkError(code: string | string[] | undefined, nextStep: string): string | null {
  if (typeof code !== "string" || !LINK_ERRORS.has(code)) return null;
  return `That link didn't work. It may have expired, already been used, or been replaced by a newer email. ${nextStep}`;
}
