import { safeEqual } from "@/lib/safe-equal";

// Every cron route is a public URL gated only by `Authorization: Bearer
// <CRON_SECRET>`. Comparing against a template string failed OPEN when the
// secret was unset: `Bearer ${undefined}` is the literal "Bearer undefined",
// which anyone can send (AI Scan alert #45). This refuses everything when the
// secret is missing or blank.
export function isCronAuthorized(
  authHeader: string | null,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const secret = env.CRON_SECRET?.trim();
  if (!secret || !authHeader) return false;
  return safeEqual(authHeader, `Bearer ${secret}`);
}
