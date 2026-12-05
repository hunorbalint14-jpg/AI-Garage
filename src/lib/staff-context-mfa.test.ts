import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// AI Scan alerts #9 / #29: MFA was enforced only by the staff layout's
// redirect, which guards page renders. Server actions and route handlers get
// their context from requireStaffContext / getStaffContext, which never looked
// at MFA, so a password-only session could call them directly.

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => (k === "x-tenant-slug" ? "smith-motors" : null) }),
  cookies: async () => ({ get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined) }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "u_owner", email: "owner@example.test" } } }) },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/platform-admin", () => ({ isPlatformAdminUser: async () => false }));
// Org + membership come from the Redis cache, so the loader runs no queries.
let orgRole: "owner" | "admin" | "accountant" | null = "owner";
vi.mock("@/lib/redis", () => ({
  cacheGet: async (key: string) =>
    key.startsWith("stafforg:")
      ? {
          id: "o_1", slug: "smith-motors", name: "Smith Motors", primary_color: null, logo_url: null,
          dpa_version: null, primary_location_id: "l_1", tenant_plan: null, tenant_subscription_status: null,
          tenant_current_period_end: null, tenant_trial_end: null,
          locations: [{ id: "l_1", slug: "main", name: "Main", live_at: null }],
        }
      : { orgRole, locRows: orgRole ? {} : { l_1: { role: "mechanic", permissions: {}, mot_tester: false, mot_qc_reviewer: false } } },
  cacheSet: async () => {},
  cacheDel: async () => {},
}));

const { MFA_COOKIE, makeMfaValue } = await import("@/lib/mfa-cookie");
const { getStaffContext, getStaffContextAllowingMfaPending, requireStaffContext } = await import("./staff-context");

const ENV = { ...process.env };
beforeEach(() => {
  jar.clear();
  orgRole = "owner";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-signing-secret";
  process.env.OWNER_MFA_ENFORCED = "true";
});
afterEach(() => {
  process.env = { ...ENV };
});

describe("staff context MFA gate (enforcement on)", () => {
  it("an owner without a step-up gets no context from actions and routes", async () => {
    await expect(requireStaffContext()).rejects.toThrow("REDIRECT:/staff/mfa");
    expect(await getStaffContext()).toBeNull();
  });

  it.each(["admin", "accountant"] as const)("the same applies to an org %s", async (role) => {
    orgRole = role;
    await expect(requireStaffContext()).rejects.toThrow("REDIRECT:/staff/mfa");
  });

  it("the pre-step-up steps still get the context", async () => {
    expect((await requireStaffContext({ allowMfaPending: true })).user.id).toBe("u_owner");
    expect((await getStaffContextAllowingMfaPending())?.user.id).toBe("u_owner");
  });

  it("a step-up cookie for this user clears the gate", async () => {
    jar.set(MFA_COOKIE, await makeMfaValue("u_owner", Date.now()));
    expect((await requireStaffContext()).user.id).toBe("u_owner");
    expect((await getStaffContext())?.user.id).toBe("u_owner");
  });

  it("a step-up cookie minted for another user does not", async () => {
    jar.set(MFA_COOKIE, await makeMfaValue("u_someone_else", Date.now()));
    await expect(requireStaffContext()).rejects.toThrow("REDIRECT:/staff/mfa");
  });

  it("branch staff without an org role are not gated", async () => {
    orgRole = null;
    expect((await requireStaffContext()).locationRole).toBe("mechanic");
  });
});

describe("staff context MFA gate (enforcement off)", () => {
  it("does not block anyone", async () => {
    process.env.OWNER_MFA_ENFORCED = "false";
    expect((await requireStaffContext()).user.id).toBe("u_owner");
    expect(await getStaffContext()).not.toBeNull();
  });
});
