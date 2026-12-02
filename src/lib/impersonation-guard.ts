import type { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdmin } from "@/lib/platform-admin";

// Who a tenant owner/admin may impersonate from /staff/dev.
//
// Auth users are GLOBAL: one account can be staff at one garage, a customer at
// another and a platform operator at the same time, and a session minted for it
// works everywhere that account works (the sb-* cookies are readable and
// portable). So "is the target in my org?" is not enough. Impersonating is only
// safe when everything the target account can reach is inside the caller's own
// organisation. Anything else hands the caller a session that crosses the
// tenant boundary.
//
// Deliberately NOT a "use server" module: nothing here may be callable as a
// server action.

type Admin = ReturnType<typeof createAdminClient>;

export type ImpersonationKind = "staff" | "customer";

export type TargetFootprint = {
  // Platform operator (env allowlist or platform_admins row). They get owner
  // access to every tenant through is_platform_admin(), so never impersonable.
  isPlatformAdmin: boolean;
  // Every organisation the account reaches: org member, branch staff, linked
  // customer, or an unlinked customer row with the same email. The customer
  // portal links customers by email (getPortalContext), so an email match is
  // reach even before a user_id is set.
  orgIds: string[];
  // org_users role in the caller's org, if any.
  orgRoleInCallerOrg: string | null;
  // Has an org_users row in the caller's org, or a location_users row at one
  // of its branches.
  isStaffInCallerOrg: boolean;
};

export type ImpersonationDecision = { ok: true } | { ok: false; reason: string };

export function evaluateImpersonation(input: {
  callerUserId: string;
  callerOrgId: string;
  callerOrgRole: "owner" | "admin" | "accountant" | null;
  // null when the customer has no login yet (checked before one is created).
  targetUserId: string | null;
  kind: ImpersonationKind;
  footprint: TargetFootprint;
}): ImpersonationDecision {
  const { callerUserId, callerOrgId, callerOrgRole, targetUserId, kind, footprint } = input;

  if (callerOrgRole !== "owner" && callerOrgRole !== "admin") {
    return { ok: false, reason: "Owner or admin only." };
  }
  if (targetUserId && targetUserId === callerUserId) {
    return { ok: false, reason: "You can't impersonate yourself." };
  }
  if (footprint.isPlatformAdmin) {
    return { ok: false, reason: "Platform administrator accounts can't be impersonated." };
  }
  if (footprint.orgIds.some((id) => id !== callerOrgId)) {
    return {
      ok: false,
      reason: "This account is also used at another garage, so it can't be impersonated from here.",
    };
  }
  if (kind === "staff" && !footprint.isStaffInCallerOrg) {
    return { ok: false, reason: "This user isn't a member of your organisation." };
  }
  if (callerOrgRole === "admin" && footprint.orgRoleInCallerOrg === "owner") {
    return { ok: false, reason: "Admins can't impersonate the organisation owner." };
  }
  return { ok: true };
}

// Escape LIKE wildcards so an email is matched literally by ilike.
// `_` is common in real addresses and would otherwise match any character.
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// Resolve everything the target account reaches. Returns null if any lookup
// fails: callers must treat that as a denial (fail closed), never as an empty
// footprint.
export async function loadTargetFootprint(
  admin: Admin,
  target: { id: string | null; email: string },
  callerOrgId: string,
): Promise<TargetFootprint | null> {
  const email = target.email.trim();
  const byEmail = admin
    .from("customers")
    .select("organization_id")
    .ilike("email", escapeLike(email));

  if (!target.id) {
    const { data, error } = await byEmail;
    if (error) return null;
    return {
      isPlatformAdmin: isPlatformAdmin(email),
      orgIds: uniq((data ?? []).map((r) => (r as { organization_id: string }).organization_id)),
      orgRoleInCallerOrg: null,
      isStaffInCallerOrg: false,
    };
  }

  const userId = target.id;
  const [orgUsers, locationUsers, linkedCustomers, emailCustomers, platformRow] = await Promise.all([
    admin.from("org_users").select("organization_id, role").eq("user_id", userId),
    admin.from("location_users").select("location_id").eq("user_id", userId),
    admin.from("customers").select("organization_id").eq("user_id", userId),
    byEmail,
    admin.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle(),
  ]);
  if (orgUsers.error || locationUsers.error || linkedCustomers.error || emailCustomers.error || platformRow.error) {
    return null;
  }

  // Two plain queries rather than a location_users -> locations embed, so a
  // future second FK between them can't silently null this out (PGRST201).
  const locationIds = uniq(
    (locationUsers.data ?? []).map((r) => (r as { location_id: string }).location_id),
  );
  let locationOrgIds: string[] = [];
  if (locationIds.length > 0) {
    const { data, error } = await admin
      .from("locations")
      .select("id, organization_id")
      .in("id", locationIds);
    if (error) return null;
    locationOrgIds = (data ?? []).map((r) => (r as { organization_id: string }).organization_id);
  }

  const orgRows = (orgUsers.data ?? []) as { organization_id: string; role: string }[];
  const orgIds = uniq([
    ...orgRows.map((r) => r.organization_id),
    ...locationOrgIds,
    ...(linkedCustomers.data ?? []).map((r) => (r as { organization_id: string }).organization_id),
    ...(emailCustomers.data ?? []).map((r) => (r as { organization_id: string }).organization_id),
  ]);

  return {
    isPlatformAdmin: isPlatformAdmin(email) || !!platformRow.data,
    orgIds,
    orgRoleInCallerOrg: orgRows.find((r) => r.organization_id === callerOrgId)?.role ?? null,
    isStaffInCallerOrg:
      orgRows.some((r) => r.organization_id === callerOrgId) || locationOrgIds.includes(callerOrgId),
  };
}

function uniq(ids: (string | null | undefined)[]): string[] {
  return [...new Set(ids.filter((id): id is string => !!id))];
}
