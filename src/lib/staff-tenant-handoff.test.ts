import { describe, it, expect, vi, beforeEach } from "vitest";

type Row = Record<string, unknown>;

// In-memory stand-in for the service-role client: auth admin calls are spies,
// table reads apply their eq filters so membership lookups behave for real.
const state = {
  users: {} as Record<string, { id: string; email: string | null }>,
  tables: {} as Record<string, Row[]>,
  linkError: null as { message: string } | null,
};
const generateLink = vi.fn(async ({ email }: { type: string; email: string }) =>
  state.linkError
    ? { data: null, error: state.linkError }
    : { data: { properties: { hashed_token: `hash for ${email}` } }, error: null },
);
const getUserById = vi.fn(async (id: string) => {
  const user = state.users[id];
  return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "User not found" } };
});

function from(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  const rows = () => (state.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
  const chain: Record<string, unknown> = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    eq: (col: string, val: unknown) => (filters.push((r) => r[col] === val), chain),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
  };
  return chain;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from, auth: { admin: { getUserById, generateLink } } }),
}));

const { createStaffTenantHandoff, handoffUrl } = await import("./staff-tenant-handoff");

beforeEach(() => {
  generateLink.mockClear();
  getUserById.mockClear();
  state.linkError = null;
  state.users = {
    "staff-1": { id: "staff-1", email: "mechanic@acme.test" },
    "owner-1": { id: "owner-1", email: "owner@acme.test" },
    "nobody-1": { id: "nobody-1", email: "nobody@example.com" },
  };
  state.tables = {
    org_users: [{ user_id: "owner-1", organization_id: "org-acme" }],
    locations: [{ id: "loc-acme", organization_id: "org-acme", slug: "acme" }],
    location_users: [{ user_id: "staff-1", location: { slug: "acme-north" } }],
  };
});

describe("createStaffTenantHandoff", () => {
  it("mints the token for the authenticated user's own email", async () => {
    const result = await createStaffTenantHandoff("staff-1");
    expect(generateLink).toHaveBeenCalledTimes(1);
    expect(generateLink).toHaveBeenCalledWith({ type: "magiclink", email: "mechanic@acme.test" });
    expect(result).toEqual({
      url: handoffUrl("acme-north", "hash for mechanic@acme.test", "/staff/select-branch"),
      tokenHash: "hash for mechanic@acme.test",
    });
  });

  it("routes org-level members to their org's first branch", async () => {
    const result = await createStaffTenantHandoff("owner-1");
    expect(result).toEqual({
      url: handoffUrl("acme", "hash for owner@acme.test", "/staff/select-branch"),
      tokenHash: "hash for owner@acme.test",
    });
  });

  it("mints nothing for an account with no garage membership", async () => {
    const result = await createStaffTenantHandoff("nobody-1");
    expect(result).toEqual({ error: expect.stringMatching(/no garage membership/i) });
    expect(generateLink).not.toHaveBeenCalled();
  });

  it("mints nothing for an unknown user id", async () => {
    const result = await createStaffTenantHandoff("ghost");
    expect(result).toEqual({ error: "Account not found." });
    expect(generateLink).not.toHaveBeenCalled();
  });

  it("mints nothing for an account without an email", async () => {
    state.users["staff-1"] = { id: "staff-1", email: null };
    expect(await createStaffTenantHandoff("staff-1")).toEqual({ error: "Account not found." });
    expect(generateLink).not.toHaveBeenCalled();
  });

  it("surfaces a generateLink failure", async () => {
    state.linkError = { message: "rate limited" };
    expect(await createStaffTenantHandoff("staff-1")).toEqual({ error: "rate limited" });
  });
});

describe("handoffUrl", () => {
  it("points at /auth/handoff on the tenant subdomain with encoded params", () => {
    const url = new URL(handoffUrl("acme", "a+b/c=", "/staff/select-branch"));
    const root = process.env.ROOT_DOMAIN ?? process.env.NEXT_PUBLIC_ROOT_DOMAIN!;
    expect(url.hostname).toBe(`acme.${root.split(":")[0]}`);
    expect(url.pathname).toBe("/auth/handoff");
    expect(url.searchParams.get("token_hash")).toBe("a+b/c=");
    expect(url.searchParams.get("next")).toBe("/staff/select-branch");
  });
});
