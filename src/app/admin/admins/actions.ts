"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { sendEmail } from "@/lib/email";
import { logAudit } from "@/lib/audit";
import { emailSchema, parseOrError } from "@/lib/validation";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants";
import { mintEmailLinkToken } from "@/lib/email-confirmation";

const ROOT = process.env.ROOT_DOMAIN ?? process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localtest.me:3000";
const ROOT_HOST = ROOT.split(":")[0];
const PORT = ROOT.includes(":") ? `:${ROOT.split(":")[1]}` : "";
const PROTO =
  ROOT_HOST === "localhost" || ROOT_HOST.endsWith("localtest.me") || ROOT_HOST.endsWith(".local") ? "http" : "https";

// Mint a one-time cross-subdomain sign-in link for `email` that lands on `host`
// at `next` (via the /auth/handoff OTP-verify route — which, unlike
// /auth/callback, does not rewrite the destination to /staff). For an
// unconfirmed account Supabase may issue a signup token, which verifyOtp needs
// to be told about.
async function mintHandoff(email: string, host: string, next: string): Promise<string | null> {
  const token = await mintEmailLinkToken(email);
  if (!token) return null;
  const typeParam = token.type === "magiclink" ? "" : `&type=${token.type}`;
  return `${PROTO}://${host}${PORT}/auth/handoff?token_hash=${encodeURIComponent(token.tokenHash)}&next=${encodeURIComponent(next)}${typeParam}`;
}

// The sign-in link goes only to the invitee's inbox, never back to the inviter.
export type InviteResult = { error: string } | { success: true };

// Invite a new platform admin. Creates (or reuses) the Supabase user, adds the
// platform_admins row immediately, and emails a branded one-time link to the
// admin dashboard where they can set a password.
export async function invitePlatformAdmin(formData: FormData): Promise<InviteResult> {
  const inviter = await requirePlatformAdmin();

  const emailParsed = parseOrError(emailSchema, formData.get("email"));
  if ("error" in emailParsed) return emailParsed;
  const email = emailParsed.data;

  const admin = createAdminClient();

  // Find an existing auth user, else create one. Never mark the address
  // confirmed here (AI Scan alert #60): confirming an existing unconfirmed
  // account made the password of whoever registered it valid, and that person
  // then held platform-admin access. Redeeming the emailed link confirms the
  // address, and replaces any password set before confirmation
  // (lib/unverified-password). Same rule as staff invites.
  const { data: existingId, error: lookupError } = await admin.rpc("user_id_by_email", { p_email: email });
  if (lookupError) return { error: lookupError.message };

  let userId: string;
  if (existingId) {
    userId = existingId as string;
  } else {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      email_confirm: false,
    });
    if (createErr || !created.user) return { error: createErr?.message ?? "Could not create user." };
    userId = created.user.id;
  }

  const { error: insErr } = await admin
    .from("platform_admins")
    .upsert({ user_id: userId, invited_by: inviter.id }, { onConflict: "user_id", ignoreDuplicates: true });
  if (insErr) return { error: insErr.message };

  const link = await mintHandoff(email, `admin.${ROOT_HOST}`, "/admin");
  if (!link) return { error: "Added, but failed to generate the invite link. Ask them to sign in at the admin login." };

  const sent = await sendEmail({
    to: email,
    subject: "You've been added as an AI Garage platform admin",
    text: `You've been granted platform-admin access to AI Garage — oversight across all garages, and owner-level access to every garage's portal.\n\nClick the link below to sign in and set your password:\n\n${link}\n\nThis link is single-use and expires shortly. If you didn't expect this, contact whoever invited you.\n\nAI Garage`,
  });

  await logAudit({
    action: "platform_admin.invite",
    actorUserId: inviter.id,
    actorEmail: inviter.email ?? null,
    entityType: "auth_user",
    entityId: userId,
    metadata: { email },
  });

  revalidatePath("/admin/admins");
  if (!sent.success) {
    return { error: `${email} is now an admin, but the email didn't send: ${sent.error} Send the invite again.` };
  }
  return { success: true };
}

export async function revokePlatformAdmin(userId: string): Promise<{ error: string } | { success: true }> {
  const actor = await requirePlatformAdmin();
  const admin = createAdminClient();
  const { error } = await admin.from("platform_admins").delete().eq("user_id", userId);
  if (error) return { error: `They are still an admin: ${error.message}` };
  await logAudit({
    action: "platform_admin.revoke",
    actorUserId: actor.id,
    actorEmail: actor.email ?? null,
    entityType: "auth_user",
    entityId: userId,
  });
  revalidatePath("/admin/admins");
  return { success: true };
}

export type PasswordResult = { error: string } | { success: true };

// Let the signed-in admin set their own password (e.g. right after accepting an
// invite via the magic link). Uses the cookie session, so no current password
// is required for this freshly-authenticated session.
export async function setOwnPassword(formData: FormData): Promise<PasswordResult> {
  await requirePlatformAdmin();
  const password = String(formData.get("password") ?? "");
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message };
  return { success: true };
}
