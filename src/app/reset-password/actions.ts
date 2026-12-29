"use server";

import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { consumeResetToken } from "@/lib/reset-token";
import { STAFF_LANDING_PATH } from "@/lib/staff-tenant-handoff";
import { getCurrentTenant, resolvePortalForUser } from "@/lib/tenant-data";

export type UpdatePasswordResult =
  | { error: string }
  | { error: string; needsNewLink: true }
  | { success: true; portal: string };

// The reset link has usually signed the visitor in already; the portals send
// anyone it hasn't to their own sign-in page.
async function portalPath(userId: string): Promise<string> {
  if ((await headers()).get("x-platform-host") === "1") return "/admin";
  if (!(await getCurrentTenant())) return "/staff/login";
  return (await resolvePortalForUser(userId)).portal === "staff" ? STAFF_LANDING_PATH : "/dashboard";
}

export async function updatePassword(
  formData: FormData,
): Promise<UpdatePasswordResult> {
  const limited = await enforceRateLimit("login");
  if (!limited.ok) return tooManyAttemptsError(limited.retryAfter);

  const token = formData.get("token") as string | null;
  const password = formData.get("password") as string | null;
  const confirm = formData.get("confirm") as string | null;

  if (!token) return { error: "This reset link is incomplete.", needsNewLink: true };
  if (!password || password.length < MIN_PASSWORD_LENGTH)
    return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` };
  if (password !== confirm) return { error: "Passwords don't match." };

  const payload = await consumeResetToken(token);
  if (!payload)
    return {
      error: "This reset link has expired or was already used.",
      needsNewLink: true,
    };

  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(payload.uid, {
    password,
  });

  if (error) return { error: error.message };
  return { success: true, portal: await portalPath(payload.uid) };
}
