import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #1: garage signup used to create the owner with the email
// pre-confirmed, so anyone could sign up with a customer's address, or one on
// PLATFORM_ADMIN_EMAILS, and be trusted as that person.

vi.mock("next/server", () => ({ after: (fn: () => unknown) => fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/slug-availability", () => ({ findSlugConflict: vi.fn(async () => null) }));
vi.mock("@/lib/signup-welcome", () => ({ sendOrgWelcomeEmail: vi.fn(async () => undefined) }));
const enforceRateLimit = vi.fn();
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  tooManyAttemptsError: (await importOriginal<typeof import("@/lib/rate-limit")>()).tooManyAttemptsError,
  enforceRateLimit,
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendOrgWelcomeEmail } = await import("@/lib/signup-welcome");
const { signUpGarage } = await import("./actions");

let db: ReturnType<typeof createTableFake>;

function form() {
  const fd = new FormData();
  const fields = {
    businessName: "Smith Motors",
    ownerName: "Sam Smith",
    email: "owner@smith.example",
    password: "correct-horse-battery-9",
    slug: "smith-motors",
  };
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  db = createTableFake({ organizations: [], locations: [], org_users: [] });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  enforceRateLimit.mockResolvedValue({ ok: true });
});

// AI Scan alert #73: each sign-up creates a user, an org and a branch and sends
// an email; nothing stopped a script looping it.
describe("signUpGarage rate limit", () => {
  it("counts sign-ups per IP", async () => {
    await signUpGarage(form());
    expect(enforceRateLimit).toHaveBeenCalledWith("signup");
  });

  it("creates nothing once the IP is over the limit", async () => {
    enforceRateLimit.mockResolvedValue({ ok: false, retryAfter: 1800 });
    expect(await signUpGarage(form())).toEqual({ error: "Too many attempts. Please try again in 30 minutes." });
    expect(db.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });
});

describe("signUpGarage", () => {
  it("creates the owner UNCONFIRMED and returns 'check your inbox'", async () => {
    const res = await signUpGarage(form());
    expect(res).toEqual({
      checkEmail: true,
      email: "owner@smith.example",
      loginUrl: expect.stringMatching(/smith-motors\..+\/staff\/login\?email=owner%40smith\.example$/),
    });
    expect(db.admin.auth.admin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: "owner@smith.example", email_confirm: false }),
    );
  });

  it("sets up the garage with the new user as owner", async () => {
    await signUpGarage(form());
    const owner = [...db.users.values()].find((u) => u.email === "owner@smith.example");
    expect(db.tables.organizations).toContainEqual(expect.objectContaining({ slug: "smith-motors" }));
    expect(db.tables.org_users).toContainEqual(expect.objectContaining({ user_id: owner?.id, role: "owner" }));
  });

  it("puts a confirm link for the garage's subdomain in the welcome email", async () => {
    await signUpGarage(form());
    expect(sendOrgWelcomeEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "owner@smith.example",
        slug: "smith-motors",
        confirmUrl: expect.stringMatching(
          /^https?:\/\/smith-motors\.[^/]+\/auth\/handoff\?token_hash=hash%3Aowner%40smith\.example&next=%2Fstaff%2Fselect-branch&intent=confirm$/,
        ),
      }),
    );
  });

  it("removes the user and creates no garage if the confirmation link can't be minted", async () => {
    db.admin.auth.admin.generateLink.mockResolvedValueOnce({ data: null, error: { message: "boom" } } as never);
    expect(await signUpGarage(form())).toEqual({ error: expect.stringMatching(/email confirmation/i) });
    expect(db.users.size).toBe(0);
    expect(db.tables.organizations).toEqual([]);
    expect(sendOrgWelcomeEmail).not.toHaveBeenCalled();
  });
});
