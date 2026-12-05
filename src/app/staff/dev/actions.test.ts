import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #28: minting an impersonation session redeems a magic link,
// and redeeming one for an UNCONFIRMED account confirms its email. Dev tools
// must never confirm an address on its owner's behalf, nor create logins.

const cookieJar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...cookieJar].map(([name, value]) => ({ name, value })),
    get: (name: string) => (cookieJar.has(name) ? { name, value: cookieJar.get(name)! } : undefined),
    set: (name: string, value: string) => void cookieJar.set(name, value),
    delete: (name: string) => void cookieJar.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
const verifyOtp = vi.fn(async () => ({ error: null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { verifyOtp } }) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { impersonateStaff, impersonateCustomer } = await import("./actions");

let db: ReturnType<typeof createTableFake>;

beforeEach(() => {
  vi.clearAllMocks();
  cookieJar.clear();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
  db = createTableFake(
    {
      locations: [{ id: "l_test", organization_id: "o_test" }],
      location_users: [
        { user_id: "u_staff", location_id: "l_test" },
        { user_id: "u_pending", location_id: "l_test" },
      ],
      customers: [
        { id: "c_linked", organization_id: "o_test", email: "jo@example.com", user_id: "u_jo", full_name: "Jo" },
        { id: "c_unconfirmed", organization_id: "o_test", email: "kim@example.com", user_id: "u_kim", full_name: "Kim" },
        { id: "c_nologin", organization_id: "o_test", email: "sam@example.com", user_id: null, full_name: "Sam" },
      ],
    },
    {
      users: [
        { id: "u_staff", email: "staff@garage.test", email_confirmed_at: "2026-01-01T00:00:00Z" },
        { id: "u_pending", email: "pending@example.com", email_confirmed_at: null },
        { id: "u_jo", email: "jo@example.com", email_confirmed_at: "2026-01-01T00:00:00Z" },
        { id: "u_kim", email: "kim@example.com", email_confirmed_at: null },
      ],
    },
  );
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

describe("dev-tools impersonation never confirms an email", () => {
  it("still impersonates confirmed in-org staff", async () => {
    expect(await impersonateStaff("u_staff")).toEqual({ success: true, redirect: "/staff" });
    expect(verifyOtp).toHaveBeenCalled();
  });

  it("refuses an unconfirmed staff account and mints nothing", async () => {
    expect(await impersonateStaff("u_pending")).toEqual({ error: expect.stringMatching(/hasn't confirmed/i) });
    expect(db.admin.auth.admin.generateLink).not.toHaveBeenCalled();
    expect(db.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("still impersonates a customer with a confirmed login", async () => {
    expect(await impersonateCustomer("c_linked")).toEqual({ success: true, redirect: "/dashboard" });
  });

  it("refuses a customer whose login is unconfirmed", async () => {
    expect(await impersonateCustomer("c_unconfirmed")).toEqual({ error: expect.stringMatching(/hasn't confirmed/i) });
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("no longer creates a login for a customer who hasn't signed up", async () => {
    expect(await impersonateCustomer("c_nologin")).toEqual({ error: expect.stringMatching(/hasn't created a login/i) });
    expect(db.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(db.tables.customers.find((c) => c.id === "c_nologin")?.user_id).toBeNull();
  });
});
