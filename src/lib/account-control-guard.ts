import type { createAdminClient } from "@/lib/supabase/admin";
import { isPlatformAdmin } from "@/lib/platform-admin";

// When a tenant owner/admin may take control of another user's ACCOUNT:
// impersonate it (/staff/dev), set its password, reset its MFA or hand out a
// login link for it (Team page).
//
// Auth users are GLOBAL: one account can be staff at one garage, a customer at
// another and a platform operator at the same time, and control of it (a
// session, a password, a login link) works everywhere that account works. So
// "is the target in my org?" is not enough: anyone can be added to an org by
// invite. Account control is only safe when everything the target account can
// reach is inside the caller's own organisation. Anything else lets the caller
// cross the tenant boundary.
//
// Deliberately NOT a "use server" module: nothing here may be callable as a
// server action.

type Admin = ReturnType<typeof createAdminClient>;

export type AccountKind = "staff" | "customer";
// What the caller is doing to the account; only changes the wording.
export type AccountAction = "impersonate" | "change";

export type TargetFootprint = {
  // Platform operator (env allowlist or platform_admins row). They get owner
  // access to every tenant through is_platform_admin(), so never controllable
  // from a tenant.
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

export type AccountControlDecision = { ok: true } | { ok: false; reason: string };

export type AccountControlCaller = {
  userId: string;
  orgId: string;
  orgRole: "owner" | "admin" | "accountant" | null;
};

export function evaluateAccountControl(input: {
  caller: AccountControlCaller;
  // null when the customer has no login yet (checked before one is created).
  targetUserId: string | null;
  kind: AccountKind;
  action: AccountAction;
  footprint: TargetFootprint;
}): AccountControlDecision {
  const { caller, targetUserId, kind, action, footprint } = input;
  const done = action === "impersonate" ? "impersonated" : "changed";

  if (caller.orgRole !== "owner" && caller.orgRole !== "admin") {
    return { ok: false, reason: "Owner or admin only." };
  }
  if (targetUserId && targetUserId === caller.userId) {
    return {
      ok: false,
      reason:
        action === "impersonate"
          ? "You can't impersonate yourself."
          : "Use your own profile settings to change your own account.",
    };
  }
  if (footprint.isPlatformAdmin) {
    return { ok: false, reason: `Platform administrator accounts can't be ${done} from a garage.` };
  }
  if (kind === "staff" && !footprint.isStaffInCallerOrg) {
    return { ok: false, reason: "This user isn't a member of your organisation." };
  }
  if (footprint.orgIds.some((id) => id !== caller.orgId)) {
    return {
      ok: false,
      reason: `This account is also used at another garage, so it can't be ${done} from here.`,
    };
  }
  if (caller.orgRole === "admin" && footprint.orgRoleInCallerOrg === "owner") {
    return { ok: false, reason: `The organisation owner's account can't be ${done} by an admin.` };
  }
  return { ok: true };
}

// True when nothing the account (or, before it exists, its email) reaches lies
// outside `orgId`. Used where there's no staff-membership requirement, e.g. to
// decide whether an invite link may be shown to the inviter.
export function isConfinedToOrg(footprint: TargetFootprint, orgId: string): boolean {
  return !footprint.isPlatformAdmin && footprint.orgIds.every((id) => id === orgId);
}

// Load the target's footprint and evaluate it. Lookup failure is a denial.
export async function checkAccountControl(
  admin: Admin,
  caller: AccountControlCaller,
  target: { id: string | null; email: string },
  kind: AccountKind,
  action: AccountAction,
): Promise<AccountControlDecision> {
  const footprint = await loadTargetFootprint(admin, target, caller.orgId);
  if (!footprint) return { ok: false, reason: "Could not verify this account. Try again." };
  return evaluateAccountControl({ caller, targetUserId: target.id, kind, action, footprint });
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
