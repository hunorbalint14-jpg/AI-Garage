import { describe, it, expect, afterEach } from "vitest";
import {
  escapeLike,
  evaluateImpersonation,
  loadTargetFootprint,
  type TargetFootprint,
} from "./impersonation-guard";

const ORG_A = "org-a";
const ORG_B = "org-b";
const CALLER = "caller-user";
const TARGET = "target-user";

type Row = Record<string, unknown>;

// Minimal PostgREST stand-in: applies eq / in / ilike filters to in-memory rows
// so the tests exercise the real query shapes, not just the aggregation.
function fakeAdmin(tables: Record<string, Row[]>, failOn?: string) {
  return {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      const run = () =>
        failOn === table
          ? { data: null, error: { message: "boom" } }
          : { data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null };
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, val: unknown) => (filters.push((r) => r[col] === val), chain),
        in: (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), chain),
        ilike: (col: string, pattern: string) => {
          const literal = pattern.replace(/\\([\\%_])/g, "$1").toLowerCase();
          filters.push((r) => String(r[col] ?? "").toLowerCase() === literal);
          return chain;
        },
        maybeSingle: () => {
          const r = run();
          return Promise.resolve({ data: r.data?.[0] ?? null, error: r.error });
        },
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
          Promise.resolve(run()).then(resolve, reject),
      };
      return chain;
    },
  } as never;
}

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

function decide(overrides: Partial<Parameters<typeof evaluateImpersonation>[0]> = {}) {
  return evaluateImpersonation({
    callerUserId: CALLER,
    callerOrgId: ORG_A,
    callerOrgRole: "owner",
    targetUserId: TARGET,
    kind: "staff",
    footprint: footprint(),
    ...overrides,
  });
}

describe("evaluateImpersonation", () => {
  it("lets an owner impersonate staff whose whole footprint is in their org", () => {
    expect(decide()).toEqual({ ok: true });
  });

  it("only owners and admins may impersonate", () => {
    expect(decide({ callerOrgRole: "accountant" }).ok).toBe(false);
    expect(decide({ callerOrgRole: null }).ok).toBe(false);
  });

  it("refuses self-impersonation", () => {
    expect(decide({ targetUserId: CALLER }).ok).toBe(false);
  });

  it("never allows a platform administrator as the target", () => {
    const d = decide({ footprint: footprint({ isPlatformAdmin: true }) });
    expect(d).toEqual({ ok: false, reason: expect.stringMatching(/platform administrator/i) });
  });

  it("refuses an account that also reaches another organisation", () => {
    const d = decide({ footprint: footprint({ orgIds: [ORG_A, ORG_B] }) });
    expect(d).toEqual({ ok: false, reason: expect.stringMatching(/another garage/i) });
  });

  it("refuses an account that only belongs to another organisation", () => {
    expect(decide({ footprint: footprint({ orgIds: [ORG_B], isStaffInCallerOrg: false }) }).ok).toBe(false);
  });

  it("requires staff targets to be members of the caller's org", () => {
    const d = decide({ footprint: footprint({ orgIds: [], isStaffInCallerOrg: false }) });
    expect(d).toEqual({ ok: false, reason: expect.stringMatching(/isn't a member/i) });
  });

  it("stops an admin escalating to the org owner, but not the reverse", () => {
    expect(decide({ callerOrgRole: "admin", footprint: footprint({ orgRoleInCallerOrg: "owner" }) }).ok).toBe(false);
    expect(decide({ callerOrgRole: "owner", footprint: footprint({ orgRoleInCallerOrg: "admin" }) }).ok).toBe(true);
    expect(decide({ callerOrgRole: "admin", footprint: footprint({ orgRoleInCallerOrg: "admin" }) }).ok).toBe(true);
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

describe("escapeLike", () => {
  it("escapes LIKE wildcards and backslashes", () => {
    expect(escapeLike("a_b%c\\d")).toBe("a\\_b\\%c\\\\d");
    expect(escapeLike("plain@example.com")).toBe("plain@example.com");
  });
});
