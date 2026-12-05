"use server";

import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { logAudit } from "@/lib/audit";
import { getCurrentTenant } from "@/lib/tenant-data";
import { isEmailNotConfirmed, resendCustomerConfirmation } from "@/lib/email-confirmation";

export type CustomerAuthResult = { ok: true } | { error: string };

async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("host") ?? "localhost:3000";
  const protocol =
    host.includes("localhost") || host.includes("localtest.me") ? "http" : "https";
  return `${protocol}://${host}`;
}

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
    return { error: error.message };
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

// Send a one-time magic-link email. Rate-limited per IP+email to stop inbox
// spam / enumeration. Always reports success once past the limiter so the
// response doesn't reveal whether the email maps to an account.
export async function sendCustomerMagicLink(
  email: string,
): Promise<CustomerAuthResult> {
  const limited = await enforceRateLimit("email", email);
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  const supabase = await createClient();
  const origin = await requestOrigin();
  // Never creates an account: accounts come from /register (or staff), and
  // public sign-up is off. An unknown address gets the same answer as a known
  // one, so the response doesn't reveal which emails have accounts.
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${origin}/auth/callback?next=/dashboard`, shouldCreateUser: false },
  });
  if (error && !isSignupNotAllowed(error)) return { error: error.message };
  return { ok: true };
}

// GoTrue's answer to an OTP for an address with no account when it may not create one.
function isSignupNotAllowed(error: { code?: string; message?: string }): boolean {
  return error.code === "otp_disabled" || /signups? not allowed/i.test(error.message ?? "");
}
