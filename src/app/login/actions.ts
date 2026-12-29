"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { logAudit } from "@/lib/audit";
import { getCurrentTenant } from "@/lib/tenant-data";
import { passwordSignInError } from "@/lib/login-link-error";
import { isEmailNotConfirmed, resendCustomerConfirmation } from "@/lib/email-confirmation";
import { sendSignInLink } from "@/lib/sign-in-link";

export type CustomerAuthResult = { ok: true } | { error: string };

// Server-side customer password sign-in, rate-limited per IP+email before
// hitting Supabase (the old client-side call could not be throttled).
export async function signInCustomer(
  email: string,
  password: string,
): Promise<CustomerAuthResult> {
  const limited = await enforceRateLimit("login", email);
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  const supabase = await createClient();
  const [{ error }, tenant] = await Promise.all([
    supabase.auth.signInWithPassword({ email, password }),
    getCurrentTenant(),
  ]);
  const organizationId = tenant?.organization.id ?? null;

  if (error) {
    await logAudit({
      action: "auth.login_failed",
      actorUserId: null,
      actorEmail: email,
      organizationId,
      metadata: { method: "password", portal: "customer", reason: error.message },
    });
    // Registration creates the account unconfirmed. A right password on one
    // means the confirmation link was lost or expired: send a fresh one to
    // their inbox, throttled like any other email we send on request. It keeps
    // their password; "Email link" would replace it (AI Scan alert #65).
    if (isEmailNotConfirmed(error)) {
      const emailLimit = organizationId ? await enforceRateLimit("email", email) : { ok: false };
      const sent =
        emailLimit.ok && organizationId ? await resendCustomerConfirmation(email, organizationId) : false;
      return {
        error: sent
          ? `Please confirm your email first. We've sent a new confirmation link to ${email}.`
          : "Please confirm your email first, using the link we emailed you. Try again in a few minutes for a new one.",
      };
    }
    return { error: passwordSignInError(error) };
  }

  const { data: { user } } = await supabase.auth.getUser();
  await logAudit({
    action: "auth.login",
    actorUserId: user?.id ?? null,
    actorEmail: user?.email ?? email,
    organizationId,
    metadata: { method: "password", portal: "customer" },
  });
  return { ok: true };
}

// Email a one-time sign-in link. Rate-limited per IP+email to stop inbox spam.
// The lookup and send run after the response, so neither the answer nor how
// long it takes reveals whether the address has an account.
export async function sendCustomerMagicLink(
  email: string,
): Promise<CustomerAuthResult> {
  const address = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!address.includes("@")) return { error: "Enter your email address." };

  const limited = await enforceRateLimit("email", address);
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  const [h, tenant] = await Promise.all([headers(), getCurrentTenant()]);
  const platformAdmin = h.get("x-platform-host") === "1";
  after(() => sendSignInLink(address, { tenant, platformAdmin }));
  return { ok: true };
}
