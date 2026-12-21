"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { getCurrentTenant } from "@/lib/tenant-data";
import { sendPasswordReset } from "@/lib/password-reset";

export type ForgotPasswordResult = { ok: true } | { error: string };

// Send a password-reset email, rate-limited per IP+email so the endpoint can't
// be used to spam a victim's inbox. The lookup and send run after the response,
// so neither the answer nor how long it takes reveals whether the address has
// an account.
export async function requestPasswordReset(
  email: string,
): Promise<ForgotPasswordResult> {
  const address = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!address.includes("@")) return { error: "Enter your email address." };

  const limited = await enforceRateLimit("email", address);
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  const [h, tenant] = await Promise.all([headers(), getCurrentTenant()]);
  const platformAdmin = h.get("x-platform-host") === "1";
  after(() => sendPasswordReset(address, { tenant, platformAdmin }));
  return { ok: true };
}
