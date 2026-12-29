"use server";

import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { logAudit } from "@/lib/audit";
import { getCurrentTenant } from "@/lib/tenant-data";
import { createStaffTenantHandoff } from "@/lib/staff-tenant-handoff";
import { handoffBindingCookie } from "@/lib/handoff-binding";
import { passwordSignInError } from "@/lib/login-link-error";
import { isEmailNotConfirmed, resendStaffConfirmation } from "@/lib/email-confirmation";

const ROOT =
  process.env.ROOT_DOMAIN ??
  process.env.NEXT_PUBLIC_ROOT_DOMAIN ??
  "localtest.me:3000";
const ROOT_HOST = ROOT.split(":")[0];

// Server-side staff password sign-in. Runs through the rate limiter (per
// IP+email) before touching Supabase, so brute-force / credential-stuffing is
// throttled — which a client-side signInWithPassword could not enforce. On the
// root marketing domain it returns a cross-subdomain handoff URL; on a tenant
// subdomain it returns "/staff".
export async function signInStaff(
  email: string,
  password: string,
): Promise<{ url: string } | { error: string }> {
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
      metadata: { method: "password", portal: "staff", reason: error.message },
    });
    // Accounts start unconfirmed (signup). A right password on one means the
    // confirmation link was lost or expired: send a fresh one to their inbox,
    // throttled like any other email we send on request.
    if (isEmailNotConfirmed(error)) {
      const emailLimit = await enforceRateLimit("email", email);
      const sent = emailLimit.ok ? await resendStaffConfirmation(email) : false;
      return {
        error: sent
          ? `Please confirm your email first. We've sent a new confirmation link to ${email}.`
          : "Please confirm your email first, using the link we emailed you. Try again in a few minutes for a new one.",
      };
    }
    return { error: passwordSignInError(error) };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  await logAudit({
    action: "auth.login",
    actorUserId: user?.id ?? null,
    actorEmail: user?.email ?? email,
    organizationId,
    metadata: { method: "password", portal: "staff" },
  });

  const headersList = await headers();
  const hostname = (headersList.get("host") ?? "").split(":")[0];
  const isRootDomain = hostname === ROOT_HOST || hostname === `www.${ROOT_HOST}`;
  // Land on the branch chooser; it forwards straight to /staff for single-branch
  // users / orgs.
  if (!isRootDomain) return { url: "/staff/select-branch" };

  // Root domain — mint a handoff link to the user's tenant subdomain.
  // (The handoff itself is only a cross-domain session transfer, not a new
  // login — we already logged auth.login above.)
  if (!user) return { error: "Not signed in." };

  // The token minter lives in a plain lib module, never in this "use server"
  // file: every export here is a public server action.
  const handoff = await createStaffTenantHandoff(user.id);
  if ("error" in handoff) return handoff;
  // Mark this browser as the one the link is for, so the tenant subdomain
  // signs it in without asking (AI Scan alert #69).
  const bind = handoffBindingCookie(handoff.tokenHash);
  (await cookies()).set(bind.name, bind.value, bind.options);
  return { url: handoff.url };
}
