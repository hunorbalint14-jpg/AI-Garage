import { describe, it, expect, afterEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import {
  checkAccountControl,
  escapeLike,
  evaluateAccountControl,
  isConfinedToOrg,
  loadTargetFootprint,
  type TargetFootprint,
} from "./account-control-guard";

const ORG_A = "org-a";
const ORG_B = "org-b";
const CALLER = "caller-user";
const TARGET = "target-user";

type Row = Record<string, unknown>;
const fakeAdmin = (tables: Record<string, Row[]>, failOn?: string) =>
  createTableFake(tables, { failOn }).admin as never;

const branchA = { id: "loc-a1", organization_id: ORG_A };
const branchB = { id: "loc-b1", organization_id: ORG_B };

function footprint(overrides: Partial<TargetFootprint> = {}): TargetFootprint {
  return {
    isPlatformAdmin: false,
    orgIds: [ORG_A],
    orgRoleInCallerOrg: null,
    isStaffInCallerOrg: true,
    ...overrides,
  };
}

type EvalInput = Parameters<typeof evaluateAccountControl>[0];
function decide(overrides: Partial<Omit<EvalInput, "caller">> & { caller?: Partial<EvalInput["caller"]> } = {}) {
  const { caller, ...rest } = overrides;
  return evaluateAccountControl({
    caller: { userId: CALLER, orgId: ORG_A, orgRole: "owner", ...caller },
    targetUserId: TARGET,
    kind: "staff",
    action: "impersonate",
    footprint: footprint(),
    ...rest,
  });
}

describe("evaluateAccountControl", () => {
  it("lets an owner control staff whose whole footprint is in their org", () => {
    expect(decide()).toEqual({ ok: true });
    expect(decide({ action: "change" })).toEqual({ ok: true });
  });

  it("only owners and admins may control accounts", () => {
    expect(decide({ caller: { orgRole: "accountant" } }).ok).toBe(false);
    expect(decide({ caller: { orgRole: null } }).ok).toBe(false);
  });

  it("refuses targeting your own account, with action-specific wording", () => {
    expect(decide({ targetUserId: CALLER })).toEqual({ ok: false, reason: "You can't impersonate yourself." });
    expect(decide({ targetUserId: CALLER, action: "change" })).toEqual({
      ok: false,
      reason: expect.stringMatching(/profile settings/i),
    });
  });

  it("never allows a platform administrator as the target", () => {
    for (const action of ["impersonate", "change"] as const) {
      const d = decide({ action, footprint: footprint({ isPlatformAdmin: true }) });
      expect(d).toEqual({ ok: false, reason: expect.stringMatching(/platform administrator/i) });
    }
  });

  it("refuses an account that also reaches another organisation", () => {
    const d = decide({ action: "change", footprint: footprint({ orgIds: [ORG_A, ORG_B] }) });
    expect(d).toEqual({ ok: false, reason: expect.stringMatching(/another garage, so it can't be changed/i) });
  });

  it("refuses an account that only belongs to another organisation", () => {
    expect(decide({ footprint: footprint({ orgIds: [ORG_B], isStaffInCallerOrg: false }) }).ok).toBe(false);
  });

  it("requires staff targets to be members of the caller's org", () => {
    const d = decide({ footprint: footprint({ orgIds: [], isStaffInCallerOrg: false }) });
    expect(d).toEqual({ ok: false, reason: expect.stringMatching(/isn't a member/i) });
  });

  it("stops an admin acting on the org owner, but not the reverse", () => {
    expect(decide({ caller: { orgRole: "admin" }, footprint: footprint({ orgRoleInCallerOrg: "owner" }) }).ok).toBe(false);
    expect(decide({ caller: { orgRole: "owner" }, footprint: footprint({ orgRoleInCallerOrg: "admin" }) }).ok).toBe(true);
    expect(decide({ caller: { orgRole: "admin" }, footprint: footprint({ orgRoleInCallerOrg: "admin" }) }).ok).toBe(true);
  });

  it("allows a customer with no login yet when the email only reaches the caller's org", () => {
    const d = decide({
      kind: "customer",
      targetUserId: null,
      footprint: footprint({ orgIds: [ORG_A], isStaffInCallerOrg: false }),
    });
    expect(d).toEqual({ ok: true });
  });
});

describe("isConfinedToOrg", () => {
  it("is true only when every org reached is the given one and the target isn't an operator", () => {
    expect(isConfinedToOrg(footprint({ orgIds: [] }), ORG_A)).toBe(true);
    expect(isConfinedToOrg(footprint({ orgIds: [ORG_A] }), ORG_A)).toBe(true);
    expect(isConfinedToOrg(footprint({ orgIds: [ORG_A, ORG_B] }), ORG_A)).toBe(false);
    expect(isConfinedToOrg(footprint({ orgIds: [], isPlatformAdmin: true }), ORG_A)).toBe(false);
  });
});

describe("loadTargetFootprint", () => {
  const ORIGINAL = process.env.PLATFORM_ADMIN_EMAILS;
  afterEach(() => {
    process.env.PLATFORM_ADMIN_EMAILS = ORIGINAL;
  });

  const target = { id: TARGET, email: "mechanic@example.com" };

  it("resolves branch staff to their organisation", async () => {
    const admin = fakeAdmin({
      location_users: [{ user_id: TARGET, location_id: branchA.id }],
      locations: [branchA, branchB],
    });
    expect(await loadTargetFootprint(admin, target, ORG_A)).toEqual({
      isPlatformAdmin: false,
      orgIds: [ORG_A],
      orgRoleInCallerOrg: null,
      isStaffInCallerOrg: true,
    });
  });

  it("collects every org the account reaches: org member, branch staff and linked customer", async () => {
    const admin = fakeAdmin({
      org_users: [{ user_id: TARGET, organization_id: ORG_A, role: "admin" }],
      location_users: [{ user_id: TARGET, location_id: branchB.id }],
      locations: [branchA, branchB],
      customers: [{ user_id: TARGET, organization_id: "org-c", email: "other@example.com" }],
    });
    const fp = await loadTargetFootprint(admin, target, ORG_A);
    expect(fp?.orgIds.sort()).toEqual([ORG_A, ORG_B, "org-c"].sort());
    expect(fp?.orgRoleInCallerOrg).toBe("admin");
    expect(fp?.isStaffInCallerOrg).toBe(true);
  });

  it("counts an unlinked customer row with the same email (case-insensitive) as reach", async () => {
    const admin = fakeAdmin({
      location_users: [{ user_id: TARGET, location_id: branchA.id }],
      locations: [branchA],
      customers: [{ user_id: null, organization_id: ORG_B, email: "Mechanic@Example.com" }],
    });
    const fp = await loadTargetFootprint(admin, target, ORG_A);
    expect(fp?.orgIds.sort()).toEqual([ORG_A, ORG_B].sort());
  });

  it("matches the email literally, so `_` is not a wildcard", async () => {
    const admin = fakeAdmin({
      customers: [{ user_id: null, organization_id: ORG_B, email: "aXb@example.com" }],
    });
    const fp = await loadTargetFootprint(admin, { id: null, email: "a_b@example.com" }, ORG_A);
    expect(fp?.orgIds).toEqual([]);
  });

  it("flags a platform_admins row", async () => {
    const admin = fakeAdmin({ platform_admins: [{ user_id: TARGET }] });
    expect((await loadTargetFootprint(admin, target, ORG_A))?.isPlatformAdmin).toBe(true);
  });

  it("flags an allowlisted platform admin email, even before the account exists", async () => {
    process.env.PLATFORM_ADMIN_EMAILS = "ops@aigarage.io";
    const admin = fakeAdmin({});
    const fp = await loadTargetFootprint(admin, { id: null, email: "OPS@aigarage.io" }, ORG_A);
    expect(fp?.isPlatformAdmin).toBe(true);
  });

  it("returns null when a lookup fails, so callers deny rather than see an empty footprint", async () => {
    for (const table of ["org_users", "location_users", "customers", "platform_admins", "locations"]) {
      const admin = fakeAdmin(
        { location_users: [{ user_id: TARGET, location_id: branchA.id }], locations: [branchA] },
        table,
      );
      expect(await loadTargetFootprint(admin, target, ORG_A)).toBeNull();
    }
  });
});

describe("checkAccountControl", () => {
  const caller = { userId: CALLER, orgId: ORG_A, orgRole: "owner" as const };
  const target = { id: TARGET, email: "mechanic@example.com" };

  it("allows in-org staff and denies a member who also works elsewhere", async () => {
    const inOrg = fakeAdmin({ location_users: [{ user_id: TARGET, location_id: branchA.id }], locations: [branchA, branchB] });
    expect(await checkAccountControl(inOrg, caller, target, "staff", "change")).toEqual({ ok: true });

    const twoOrgs = fakeAdmin({
      location_users: [
        { user_id: TARGET, location_id: branchA.id },
        { user_id: TARGET, location_id: branchB.id },
      ],
      locations: [branchA, branchB],
    });
    expect((await checkAccountControl(twoOrgs, caller, target, "staff", "change")).ok).toBe(false);
  });

  it("denies when the footprint can't be loaded", async () => {
    const broken = fakeAdmin({}, "org_users");
    expect(await checkAccountControl(broken, caller, target, "staff", "change")).toEqual({
      ok: false,
      reason: "Could not verify this account. Try again.",
    });
  });
});

describe("escapeLike", () => {
  it("escapes LIKE wildcards and backslashes", () => {
    expect(escapeLike("a_b%c\\d")).toBe("a\\_b\\%c\\\\d");
    expect(escapeLike("plain@example.com")).toBe("plain@example.com");
  });
});
