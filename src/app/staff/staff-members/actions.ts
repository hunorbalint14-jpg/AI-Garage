"use server";

import { type Permissions, normalisePermissions, PERMISSION_GROUPS } from "./constants";
import { revalidatePath } from "next/cache";
import {
  requireStaffContext,
  invalidateStaffMembershipCache,
  invalidateStaffMembershipCacheForOrg,
} from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { logAudit } from "@/lib/audit";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-constants";
import { emailSchema, parseOrError } from "@/lib/validation";
import { checkAccountControl } from "@/lib/account-control-guard";

export type StaffActionResult = { error: string } | { success: true };
// The invite link goes only to the invitee's inbox (see inviteStaffMember);
// notice tells the inviter what happened.
export type InviteResult = { error: string } | { success: true; notice: string };
export type LinkResult = { error: string } | { success: true; link: string };

type Admin = ReturnType<typeof createAdminClient>;
type StaffCtx = Awaited<ReturnType<typeof requireStaffContext>>;

const NOT_AT_BRANCH = "That person isn't a member of this branch.";

// Every location-scoped mutation here is keyed by (user_id, location_id) and
// runs on the service-role client, so RLS won't stop a foreign location id.
// The branch must belong to the caller's org.
async function orgOwnsLocation(admin: Admin, orgId: string, locationId: string): Promise<boolean> {
  const { data } = await admin
    .from("locations")
    .select("id")
    .eq("id", locationId)
    .eq("organization_id", orgId)
    .maybeSingle();
  return !!data;
}

// Gate for anything that takes control of a member's ACCOUNT (password, MFA,
// login link). Membership alone isn't enough: invite can add any existing
// account to an org, so the account must not reach anything outside this org
// and must not be a platform operator (see account-control-guard).
async function guardAccountControl(
  admin: Admin,
  ctx: StaffCtx,
  target: { id: string; email: string },
): Promise<{ error: string } | null> {
  const decision = await checkAccountControl(
    admin,
    { userId: ctx.user.id, orgId: ctx.organization.id, orgRole: ctx.orgRole },
    target,
    "staff",
    "change",
  );
  if (decision.ok) return null;

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.account_control_denied",
    entityType: "auth_user",
    entityId: target.id,
    metadata: { target_email: target.email, reason: decision.reason },
  });
  return { error: decision.reason };
}

// Build the URL the magiclink redirects to after auth. Must be a real
// tenant subdomain (so the invited user lands on the right garage's staff
// console) and must be on https in any non-dev environment. Filters out
// the local-dev "localtest.me" value if it leaks into prod env.
function tenantAuthCallbackUrl(slug: string): string {
  const rawRoot = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "";
  const isLocal = !rawRoot || rawRoot.includes("localtest") || rawRoot.includes("localhost");
  if (isLocal) {
    // dev fallback — Supabase redirect URLs allowlist includes localhost.
    const host = rawRoot || "localhost:3000";
    return `http://${slug}.${host}/auth/callback?next=/staff`;
  }
  return `https://${slug}.${rawRoot}/auth/callback?next=/staff`;
}

const ALLOWED_LOCATION_ROLES = [
  "manager",
  "service_advisor",
  "mechanic",
  "apprentice",
  "receptionist",
  "parts",
  "bookkeeper",
  "staff",
];

function readPermsFromForm(formData: FormData): Permissions {
  const obj: Partial<Permissions> = {};
  for (const g of PERMISSION_GROUPS) {
    for (const k of g.keys) obj[k] = formData.get(`perm_${k}`) === "on";
  }
  return normalisePermissions(obj);
}

export async function inviteStaffMember(formData: FormData): Promise<InviteResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") {
    return { error: "Owner or admin only." };
  }

  const emailParsed = parseOrError(emailSchema, formData.get("email"));
  if ("error" in emailParsed) return emailParsed;
  const email = emailParsed.data;

  const fullName = (formData.get("fullName") as string | null)?.trim() || null;
  const scope = (formData.get("scope") as string | null) ?? "location";
  const locationId = (formData.get("locationId") as string | null)?.trim() || null;
  const role = (formData.get("role") as string | null) ?? "staff";
  const templateId = (formData.get("templateId") as string | null)?.trim() || null;
  const motTester = formData.get("mot_tester") === "on";
  const motQcReviewer = formData.get("mot_qc_reviewer") === "on";
  if (scope === "location" && !locationId) return { error: "Select a location." };
  if (scope === "org" && role !== "admin" && role !== "accountant") {
    return { error: "Invalid role." };
  }
  if (scope === "location" && !ALLOWED_LOCATION_ROLES.includes(role)) {
    return { error: "Invalid role." };
  }

  const rawPerms = readPermsFromForm(formData);

  const admin = createAdminClient();

  if (scope === "location" && locationId) {
    const { data: loc } = await admin
      .from("locations")
      .select("id")
      .eq("id", locationId)
      .eq("organization_id", ctx.organization.id)
      .maybeSingle();
    if (!loc) return { error: "Location not found." };
  }

  const { data: orgRes } = await admin
    .from("organizations")
    .select("name")
    .eq("id", ctx.organization.id)
    .maybeSingle();
  const garageName = orgRes?.name ?? ctx.organization.name;

  // Never mark the address confirmed here. Only its owner may confirm it, by
  // clicking the magic link we email them: verifying a magic link for an
  // unconfirmed account confirms it and signs them in. Pre-confirming let an
  // owner register an unconfirmed account with someone else's email (and a
  // password they chose), invite it, and have it confirmed for them; the
  // password then worked and the account was trusted by email everywhere
  // (AI Scan alert #28). New accounts start unconfirmed for the same reason.
  let userId: string;
  let createdNow = false;

  const { data: { users: existing } } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const existingUser = existing.find((u) => u.email?.toLowerCase() === email);

  if (existingUser) {
    userId = existingUser.id;
    // An invite never changes an owner's membership (AI Scan alert #61). The
    // org-role upsert below would overwrite it: an admin could re-invite the
    // owner as admin or accountant, then reset their password and MFA, which
    // the account-control guard refuses only while they are owner.
    const { data: current } = await admin
      .from("org_users")
      .select("role")
      .eq("organization_id", ctx.organization.id)
      .eq("user_id", userId)
      .maybeSingle();
    if ((current as { role: string } | null)?.role === "owner") {
      return { error: "This person owns the organisation. An invite can't change their role." };
    }
  } else {
    const { data: newUser, error: createErr } = await admin.auth.admin.createUser({
      email,
      email_confirm: false,
      user_metadata: fullName ? { full_name: fullName } : {},
    });
    if (createErr) return { error: createErr.message };
    userId = newUser.user.id;
    createdNow = true;
  }

  // The magic link logs whoever holds it straight into this account (and, for
  // an unconfirmed one, confirms the email), so it goes ONLY to the invitee's
  // own inbox. There is no copy for the inviter.

  // For location-scoped invites land them on that location. For org-scoped
  // (admin) invites we land on the inviter's current location — the location
  // switcher lets them hop to any other after sign-in.
  const targetSlug = (scope === "location" && locationId
    ? (await admin.from("locations").select("slug").eq("id", locationId).maybeSingle()).data?.slug
    : null) ?? ctx.location.slug;
  const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
    options: { redirectTo: tenantAuthCallbackUrl(targetSlug) },
  });
  if (linkErr) return { error: linkErr.message };
  const inviteLink = linkData.properties.action_link;

  // Assign to org or location
  if (scope === "org" || role === "admin") {
    // Org-scope invites carry the chosen org role (admin | accountant); a
    // location-scope invite with role "admin" is the legacy org-admin path.
    const orgRole = scope === "org" ? role : "admin";
    const { error } = await admin.from("org_users").upsert(
      { organization_id: ctx.organization.id, user_id: userId, role: orgRole },
      { onConflict: "organization_id,user_id" },
    );
    if (error) return { error: error.message };
    await invalidateStaffMembershipCacheForOrg(userId, ctx.organization.id);
  } else {
    // Validate template (if provided) belongs to this org or is a system row.
    let safeTemplateId: string | null = null;
    if (templateId) {
      const { data: tpl } = await admin
        .from("role_templates")
        .select("id, organization_id, is_system")
        .eq("id", templateId)
        .maybeSingle();
      const row = tpl as { id: string; organization_id: string | null; is_system: boolean } | null;
      if (row && (row.is_system || row.organization_id === ctx.organization.id)) {
        safeTemplateId = row.id;
      }
    }

    const { error } = await admin.from("location_users").upsert(
      {
        location_id: locationId!,
        user_id: userId,
        role,
        permissions: rawPerms as unknown as Record<string, unknown>,
        template_id: safeTemplateId,
        mot_tester: motTester,
        mot_qc_reviewer: motQcReviewer,
      },
      { onConflict: "location_id,user_id" },
    );
    if (error) return { error: error.message };
    await invalidateStaffMembershipCache(userId, locationId!);

    if (safeTemplateId) {
      await logAudit({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email ?? null,
        action: "staff.template_assign",
        entityType: "location_user",
        entityId: userId,
        metadata: { location_id: locationId, template_id: safeTemplateId },
      });
    }
    if (motTester || motQcReviewer) {
      await logAudit({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        actorEmail: ctx.user.email ?? null,
        action: "staff.mot_flag_change",
        entityType: "location_user",
        entityId: userId,
        metadata: { location_id: locationId, mot_tester: motTester, mot_qc_reviewer: motQcReviewer },
      });
    }
  }

  // Send invite email via Resend
  const firstName = fullName?.split(" ")[0] ?? "there";
  await sendEmail({
    to: email,
    subject: `You've been invited to join ${garageName} on AI Garage`,
    text: `Hi ${firstName},\n\n${garageName} has invited you to join their team on AI Garage.\n\nClick the link below to accept your invite and set your password:\n\n${inviteLink}\n\nThis link expires in 24 hours. If you didn't expect this, you can ignore it.\n\nAI Garage`,
  });

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.invite",
    entityType: "auth_user",
    entityId: userId,
    metadata: { invited_email: email, scope, location_id: locationId, role },
  });

  revalidatePath("/staff/staff-members");
  return {
    success: true,
    notice:
      createdNow || !existingUser?.email_confirmed_at
        ? `Invite emailed to ${email}. Ask them to use the link in that email. Inviting them again sends a fresh link.`
        : `Invite emailed to ${email}. They already have an AI Garage account and can sign in with it.`,
  };
}

// Grant an existing org member access to an additional branch. Used by the
// Team page's "Add location access" panel — distinct from inviteStaffMember
// (which provisions/emails a brand-new user). The target must already belong to
// the org (an org_users row or another location's location_users row), so this
// can never grant access to an arbitrary auth user.
export async function grantLocationAccess(
  userId: string,
  locationId: string,
  role: string,
  templateId: string | null,
  permissions: Permissions,
  motTester: boolean,
  motQcReviewer: boolean,
): Promise<StaffActionResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") return { error: "Owner or admin only." };
  if (!ALLOWED_LOCATION_ROLES.includes(role)) return { error: "Invalid role." };

  const admin = createAdminClient();

  // Location must belong to this org.
  const { data: loc } = await admin
    .from("locations")
    .select("id")
    .eq("id", locationId)
    .eq("organization_id", ctx.organization.id)
    .maybeSingle();
  if (!loc) return { error: "Location not found." };

  // Target must already be a member of THIS org (org-level, or staff at one of
  // its branches) — never grant to an arbitrary user id from outside the org.
  const orgLocationIds = (
    (await admin.from("locations").select("id").eq("organization_id", ctx.organization.id)).data ?? []
  ).map((l) => (l as { id: string }).id);
  const [{ data: orgMember }, { data: locMember }] = await Promise.all([
    admin
      .from("org_users")
      .select("user_id")
      .eq("user_id", userId)
      .eq("organization_id", ctx.organization.id)
      .maybeSingle(),
    orgLocationIds.length
      ? admin.from("location_users").select("user_id").eq("user_id", userId).in("location_id", orgLocationIds).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!orgMember && !locMember) return { error: "That person isn't a member of this organisation." };
  if (orgMember) return { error: "This member already has organisation-wide access to all branches." };

  // Validate the template (if any) is a system row or belongs to this org.
  let safeTemplateId: string | null = null;
  if (templateId) {
    const { data: tpl } = await admin
      .from("role_templates")
      .select("id, organization_id, is_system")
      .eq("id", templateId)
      .maybeSingle();
    const row = tpl as { id: string; organization_id: string | null; is_system: boolean } | null;
    if (row && (row.is_system || row.organization_id === ctx.organization.id)) safeTemplateId = row.id;
  }

  // Refuse if they already have this branch (the UI only offers branches they
  // lack, but guard the action too).
  const { data: existing } = await admin
    .from("location_users")
    .select("user_id")
    .eq("user_id", userId)
    .eq("location_id", locationId)
    .maybeSingle();
  if (existing) return { error: "This member already has access to that branch." };

  const { error } = await admin.from("location_users").insert({
    location_id: locationId,
    user_id: userId,
    role,
    permissions: permissions as unknown as Record<string, unknown>,
    template_id: safeTemplateId,
    mot_tester: motTester,
    mot_qc_reviewer: motQcReviewer,
  });
  if (error) return { error: error.message };
  await invalidateStaffMembershipCache(userId, locationId);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.location_access_grant",
    entityType: "location_user",
    entityId: userId,
    metadata: { location_id: locationId, role, template_id: safeTemplateId },
  });

  revalidatePath("/staff/staff-members");
  return { success: true };
}

export async function resetStaffPassword(email: string): Promise<LinkResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") return { error: "Owner or admin only." };

  const admin = createAdminClient();
  const normalisedEmail = email.trim().toLowerCase();

  // Resolve the target ONLY among members of the caller's org. A project-wide
  // listUsers() scan would let an owner mint a reset link for a user in another
  // tenant, and breaks past the 1000-user page cap. (#security Phase 1)
  const orgId = ctx.organization.id;
  const [orgUsersRes, locationsRes] = await Promise.all([
    admin.from("org_users").select("user_id").eq("organization_id", orgId),
    admin.from("locations").select("id").eq("organization_id", orgId),
  ]);
  const locationIds = ((locationsRes.data ?? []) as { id: string }[]).map((l) => l.id);
  const locUsersRes = locationIds.length
    ? await admin.from("location_users").select("user_id").in("location_id", locationIds)
    : { data: [] as { user_id: string }[] };

  const memberIds = [
    ...new Set([
      ...((orgUsersRes.data ?? []) as { user_id: string }[]).map((u) => u.user_id),
      ...((locUsersRes.data ?? []) as { user_id: string }[]).map((u) => u.user_id),
    ]),
  ];

  let targetUser: { id: string; email: string; emailConfirmed: boolean } | null = null;
  for (const id of memberIds) {
    const { data: lookup } = await admin.auth.admin.getUserById(id);
    const lookupEmail = lookup?.user?.email;
    if (lookupEmail && lookupEmail.toLowerCase() === normalisedEmail) {
      targetUser = { id, email: lookupEmail, emailConfirmed: Boolean(lookup.user!.email_confirmed_at) };
      break;
    }
  }
  if (!targetUser) return { error: "User not found." };

  // The link is returned to the caller and logs straight into the account, so
  // membership isn't enough (invite can make anyone a member).
  const denied = await guardAccountControl(admin, ctx, { id: targetUser.id, email: targetUser.email });
  if (denied) return denied;

  // This link is handed to the CALLER. For an unconfirmed account, redeeming
  // it would confirm the email on the owner's behalf (AI Scan alert #28), so
  // refuse; re-sending the invite gets a fresh link to their own inbox.
  if (!targetUser.emailConfirmed) {
    return {
      error: "They haven't accepted their invite yet. Invite them again to send a fresh link to their email.",
    };
  }

  const { data, error } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: targetUser.email,
    options: { redirectTo: tenantAuthCallbackUrl(ctx.location.slug) },
  });
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.password_reset",
    entityType: "auth_user",
    entityId: targetUser.id,
    metadata: { target_email: email },
  });

  return { success: true, link: data.properties.action_link };
}

export async function setStaffPassword(
  userId: string,
  password: string,
): Promise<StaffActionResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") return { error: "Owner or admin only." };
  if (password.length < MIN_PASSWORD_LENGTH)
    return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` };

  const admin = createAdminClient();
  const { data: targetRes, error: targetErr } = await admin.auth.admin.getUserById(userId);
  const target = targetRes?.user;
  if (targetErr || !target?.email) return { error: "User not found." };
  const denied = await guardAccountControl(admin, ctx, { id: target.id, email: target.email });
  if (denied) return denied;
  // Not on an account whose owner hasn't confirmed it yet: once they confirm,
  // a password the caller chose would open an account the caller doesn't own
  // (same pre-claim as AI Scan alert #28).
  if (!target.email_confirmed_at) {
    return {
      error: "They haven't accepted their invite yet. Invite them again to send a fresh link to their email.",
    };
  }

  const { error } = await admin.auth.admin.updateUserById(target.id, { password });
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.password_set",
    entityType: "auth_user",
    entityId: userId,
  });

  return { success: true };
}

export async function resetStaffMfa(userId: string): Promise<StaffActionResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") return { error: "Owner or admin only." };
  if (userId === ctx.user.id) return { error: "Cannot reset your own MFA here — use your profile settings." };

  const admin = createAdminClient();
  const { data: { user }, error: userErr } = await admin.auth.admin.getUserById(userId);
  if (userErr || !user) return { error: userErr?.message ?? "User not found." };
  if (!user.email) return { error: "User not found." };
  const denied = await guardAccountControl(admin, ctx, { id: user.id, email: user.email });
  if (denied) return denied;

  const factors = user.factors ?? [];
  for (const factor of factors) {
    await admin.auth.admin.mfa.deleteFactor({ userId, id: factor.id });
  }

  // Also remove WebAuthn passkeys — our owner/admin MFA step-up is passkey-based
  // and separate from Supabase TOTP factors, so a reset must clear both or it's a
  // no-op for passkey-protected users. They'll be re-prompted to enrol next login.
  const { data: passkeys } = await admin
    .from("webauthn_credentials")
    .select("id")
    .eq("user_id", userId);
  const passkeyCount = (passkeys ?? []).length;
  if (passkeyCount > 0) {
    await admin.from("webauthn_credentials").delete().eq("user_id", userId);
  }

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.mfa_reset",
    entityType: "auth_user",
    entityId: userId,
    metadata: { factor_count: factors.length, passkey_count: passkeyCount },
  });

  revalidatePath("/staff/staff-members");
  return { success: true };
}

export async function updateStaffPermissions(
  userId: string,
  locationId: string,
  permissions: Permissions,
): Promise<StaffActionResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") return { error: "Owner or admin only." };

  const admin = createAdminClient();
  if (!(await orgOwnsLocation(admin, ctx.organization.id, locationId))) {
    return { error: "Location not found." };
  }
  const { data: updated, error } = await admin
    .from("location_users")
    .update({
      permissions: permissions as unknown as Record<string, unknown>,
      // Inline edits detach from template — store snapshot, drop reference.
      template_id: null,
    })
    .eq("user_id", userId)
    .eq("location_id", locationId)
    .select("user_id");

  if (error) return { error: error.message };
  if (!updated?.length) return { error: NOT_AT_BRANCH };
  await invalidateStaffMembershipCache(userId, locationId);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.permissions_update",
    entityType: "location_user",
    entityId: userId,
    metadata: { location_id: locationId, permissions: permissions as unknown as Record<string, unknown> },
  });

  revalidatePath("/staff/staff-members");
  return { success: true };
}

export async function updateStaffRole(
  userId: string,
  locationId: string,
  role: string,
): Promise<StaffActionResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") return { error: "Owner or admin only." };
  if (!ALLOWED_LOCATION_ROLES.includes(role)) return { error: "Invalid role." };

  const admin = createAdminClient();
  if (!(await orgOwnsLocation(admin, ctx.organization.id, locationId))) {
    return { error: "Location not found." };
  }
  const { data: updated, error } = await admin
    .from("location_users")
    .update({ role })
    .eq("user_id", userId)
    .eq("location_id", locationId)
    .select("user_id");

  if (error) return { error: error.message };
  if (!updated?.length) return { error: NOT_AT_BRANCH };
  await invalidateStaffMembershipCache(userId, locationId);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.role_change",
    entityType: "location_user",
    entityId: userId,
    metadata: { location_id: locationId, new_role: role },
  });

  revalidatePath("/staff/staff-members");
  return { success: true };
}

export async function updateStaffMotFlags(
  userId: string,
  locationId: string,
  motTester: boolean,
  motQcReviewer: boolean,
): Promise<StaffActionResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") return { error: "Owner or admin only." };

  const admin = createAdminClient();
  if (!(await orgOwnsLocation(admin, ctx.organization.id, locationId))) {
    return { error: "Location not found." };
  }
  const { data: updated, error } = await admin
    .from("location_users")
    .update({ mot_tester: motTester, mot_qc_reviewer: motQcReviewer })
    .eq("user_id", userId)
    .eq("location_id", locationId)
    .select("user_id");

  if (error) return { error: error.message };
  if (!updated?.length) return { error: NOT_AT_BRANCH };
  await invalidateStaffMembershipCache(userId, locationId);

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.mot_flag_change",
    entityType: "location_user",
    entityId: userId,
    metadata: { location_id: locationId, mot_tester: motTester, mot_qc_reviewer: motQcReviewer },
  });

  revalidatePath("/staff/staff-members");
  return { success: true };
}

// EV / IMI TechSafe qualification per member per location. Level 0 = none
// (clears the record). Lives next to the MOT flags on the Team edit panel.
export async function updateStaffEvQual(
  userId: string,
  locationId: string,
  level: number,
  certifiedAt: string | null,
  expiresAt: string | null,
): Promise<StaffActionResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") return { error: "Owner or admin only." };
  if (!Number.isInteger(level) || level < 0 || level > 4) return { error: "Level must be 0–4." };

  const admin = createAdminClient();
  if (!(await orgOwnsLocation(admin, ctx.organization.id, locationId))) {
    return { error: "Location not found." };
  }
  const { data: updated, error } = await admin
    .from("location_users")
    .update(
      level === 0
        ? { ev_level: null, ev_certified_at: null, ev_expires_at: null }
        : { ev_level: level, ev_certified_at: certifiedAt, ev_expires_at: expiresAt },
    )
    .eq("user_id", userId)
    .eq("location_id", locationId)
    .select("user_id");

  if (error) return { error: error.message };
  if (!updated?.length) return { error: NOT_AT_BRANCH };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "ev.qual_update",
    entityType: "location_user",
    entityId: userId,
    metadata: { location_id: locationId, level, expires_at: expiresAt },
  });

  revalidatePath("/staff/staff-members");
  revalidatePath("/staff/settings");
  return { success: true };
}

export async function removeStaffMember(
  userId: string,
  locationId: string | null,
): Promise<StaffActionResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner" && ctx.orgRole !== "admin") return { error: "Owner or admin only." };
  if (userId === ctx.user.id) return { error: "Cannot remove yourself." };

  const admin = createAdminClient();
  if (locationId && !(await orgOwnsLocation(admin, ctx.organization.id, locationId))) {
    return { error: "Location not found." };
  }

  // Capture identity BEFORE deleting the membership row so the audit entry is
  // attributable to a person, not a now-orphaned UUID. Lookup failure is
  // non-fatal — never block a security action on it. (#133)
  let removedEmail: string | null = null;
  let removedName: string | null = null;
  const { data: target } = await admin.auth.admin.getUserById(userId);
  if (target?.user) {
    removedEmail = target.user.email ?? null;
    removedName = (target.user.user_metadata?.full_name as string | undefined) ?? null;
  }

  if (locationId) {
    const { error } = await admin
      .from("location_users")
      .delete()
      .eq("user_id", userId)
      .eq("location_id", locationId);
    if (error) return { error: error.message };
    await invalidateStaffMembershipCache(userId, locationId);
  } else {
    const { error } = await admin
      .from("org_users")
      .delete()
      .eq("user_id", userId)
      .eq("organization_id", ctx.organization.id)
      .neq("role", "owner");
    if (error) return { error: error.message };
    await invalidateStaffMembershipCacheForOrg(userId, ctx.organization.id);
  }

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "staff.remove",
    entityType: locationId ? "location_user" : "org_user",
    entityId: userId,
    metadata: { location_id: locationId, removed_email: removedEmail, removed_name: removedName },
  });

  revalidatePath("/staff/staff-members");
  return { success: true };
}
