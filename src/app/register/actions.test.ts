import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #15: registration used to create the account with the email
// pre-confirmed, so anyone could register someone else's address and then open
// that person's records at any garage (the portal matches customers by email).

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-tenant-slug": "smith-motors" }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
const enforceRateLimit = vi.fn();
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  tooManyAttemptsError: (await importOriginal<typeof import("@/lib/rate-limit")>()).tooManyAttemptsError,
  enforceRateLimit,
}));
vi.mock("@/lib/email-confirmation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email-confirmation")>()),
  sendCustomerConfirmationEmail: vi.fn(async () => true),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendCustomerConfirmationEmail } = await import("@/lib/email-confirmation");
const { registerCustomer } = await import("./actions");

let db: ReturnType<typeof createTableFake>;

function form(overrides: Record<string, string> = {}) {
  const fd = new FormData();
  const fields = { fullName: "Jo Bloggs", email: "jo@example.com", password: "correct-horse-battery-9", ...overrides };
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  db = createTableFake({
    organizations: [
      {
        id: "o_smith",
        slug: "smith-motors",
        name: "Smith Motors",
        primary_color: "#123456",
        logo_url: null,
        locations: [{ id: "l_camden", name: "Camden", address: "12 High St" }],
      },
    ],
    customers: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  enforceRateLimit.mockResolvedValue({ ok: true });
});

// AI Scan alert #73: unauthenticated account creation that sends an email.
describe("registerCustomer rate limit", () => {
  it("counts registrations per IP", async () => {
    await registerCustomer(form());
    expect(enforceRateLimit).toHaveBeenCalledWith("register");
  });

  it("creates nothing and sends nothing once the IP is over the limit", async () => {
    enforceRateLimit.mockResolvedValue({ ok: false, retryAfter: 30 });
    expect(await registerCustomer(form())).toEqual({ error: "Too many attempts. Please try again in a moment." });
    expect(db.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(sendCustomerConfirmationEmail).not.toHaveBeenCalled();
  });
});

describe("registerCustomer", () => {
  it("creates the account UNCONFIRMED and asks them to check their inbox", async () => {
    expect(await registerCustomer(form())).toEqual({ success: true, checkEmail: true, email: "jo@example.com" });
    expect(db.admin.auth.admin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: "jo@example.com", email_confirm: false }),
    );
    const user = [...db.users.values()].find((u) => u.email === "jo@example.com");
    expect(user?.email_confirmed_at).toBeNull();
  });

  it("emails a confirmation link for this garage's subdomain, naming the branch", async () => {
    await registerCustomer(form());
    expect(sendCustomerConfirmationEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "jo@example.com",
        garage: { orgName: "Smith Motors", locationName: "Camden", address: "12 High St" },
        confirmUrl: expect.stringMatching(
          /^https?:\/\/smith-motors\.[^/]+\/auth\/handoff\?token_hash=hash%3Ajo%40example\.com&next=%2Fdashboard&intent=confirm$/,
        ),
      }),
    );
  });

  it("links the new customer record to the new account", async () => {
    await registerCustomer(form());
    const user = [...db.users.values()].find((u) => u.email === "jo@example.com");
    expect(db.tables.customers).toContainEqual(
      expect.objectContaining({ organization_id: "o_smith", email: "jo@example.com", user_id: user?.id }),
    );
  });

  it("undoes the account and record if the confirmation link can't be minted", async () => {
    db.admin.auth.admin.generateLink.mockResolvedValueOnce({ data: null, error: { message: "boom" } } as never);
    expect(await registerCustomer(form())).toEqual({ error: expect.stringMatching(/email confirmation/i) });
    expect(db.users.size).toBe(0);
    expect(db.tables.customers).toEqual([]);
    expect(sendCustomerConfirmationEmail).not.toHaveBeenCalled();
  });

  // Issue #793
  describe("someone staff already added", () => {
    const jane = { id: "c_1", organization_id: "o_smith", email: "jo@example.com", full_name: "Jo (Golf)", phone: "07700900123", user_id: null as string | null };

    it("gets a login and the emailed link, and the garage's record isn't touched yet", async () => {
      db.tables.customers = [{ ...jane }];
      expect(await registerCustomer(form())).toMatchObject({ success: true });
      expect(sendCustomerConfirmationEmail).toHaveBeenCalledTimes(1);
      expect(db.tables.customers).toEqual([jane]);
    });

    it("keeps the garage's record when the link can't be minted", async () => {
      db.tables.customers = [{ ...jane }];
      db.admin.auth.admin.generateLink.mockResolvedValueOnce({ data: null, error: { message: "boom" } } as never);
      expect(await registerCustomer(form())).toHaveProperty("error");
      expect(db.tables.customers).toEqual([jane]);
    });

    it("is sent to sign in when they have a login", async () => {
      db.tables.customers = [{ ...jane, user_id: "u_1" }];
      expect(await registerCustomer(form())).toEqual({ error: expect.stringMatching(/sign in/) });
      expect(db.admin.auth.admin.createUser).not.toHaveBeenCalled();
    });
  });
});
