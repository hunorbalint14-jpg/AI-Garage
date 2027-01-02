import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #1: garage signup used to create the owner with the email
// pre-confirmed, so anyone could sign up with a customer's address, or one on
// PLATFORM_ADMIN_EMAILS, and be trusted as that person.

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/slug-availability", () => ({ findSlugConflict: vi.fn(async () => null) }));
vi.mock("@/lib/signup-welcome", () => ({ sendOrgWelcomeEmail: vi.fn(async () => ({ ok: true })) }));
const emailDomainProblem = vi.fn(async (): Promise<string | null> => null);
vi.mock("@/lib/signup-email-check", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/signup-email-check")>()),
  emailDomainProblem,
}));
const enforceRateLimit = vi.fn();
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  tooManyAttemptsError: (await importOriginal<typeof import("@/lib/rate-limit")>()).tooManyAttemptsError,
  enforceRateLimit,
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendOrgWelcomeEmail } = await import("@/lib/signup-welcome");
const { signUpGarage } = await import("./actions");

let db: ReturnType<typeof createTableFake>;

function form(overrides: Record<string, string> = {}) {
  const fd = new FormData();
  const fields = {
    businessName: "Smith Motors",
    ownerName: "Sam Smith",
    email: "owner@smith.example",
    password: "correct-horse-battery-9",
    slug: "smith-motors",
    ...overrides,
  };
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  db = createTableFake({ organizations: [], locations: [], org_users: [], email_suppressions: [] });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  enforceRateLimit.mockResolvedValue({ ok: true });
  vi.stubEnv("RESEND_API_KEY", "re_test");
  emailDomainProblem.mockResolvedValue(null);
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

  it.each([
    ["facebook", "facebook"],
    ["", null],
    ["made-up", null],
  ])("saves how they heard about us: %j as %j", async (answer, saved) => {
    await signUpGarage(form({ heardFrom: answer }));
    expect(db.tables.organizations).toContainEqual(expect.objectContaining({ slug: "smith-motors", heard_from: saved }));
  });

  it("signs the garage up when the question isn't sent at all", async () => {
    await signUpGarage(form());
    expect(db.tables.organizations).toContainEqual(expect.objectContaining({ slug: "smith-motors", heard_from: null }));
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

// A sign-up whose confirm email can't arrive used to leave the org, branch and
// subdomain behind with an owner who could never sign in.
describe("signUpGarage when the confirm email can't be delivered", () => {
  function nothingCreated() {
    expect(db.users.size).toBe(0);
    expect(db.tables.organizations).toEqual([]);
    expect(db.tables.locations).toEqual([]);
    expect(db.tables.org_users).toEqual([]);
  }

  it("rejects a malformed address before creating anything", async () => {
    const res = await signUpGarage(form({ email: "+hunor@gmail.com" }));
    expect(res).toEqual({ error: expect.stringMatching(/can't start with/) });
    expect(db.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it("rejects a domain with no mail server before creating anything", async () => {
    emailDomainProblem.mockResolvedValueOnce("We can't find a mail server for “nope.co”.");
    const res = await signUpGarage(form({ email: "owner@nope.co" }));
    expect(res).toEqual({ error: expect.stringMatching(/mail server/) });
    expect(db.writes).toEqual([]);
  });

  it("rejects an address that already bounced before creating anything", async () => {
    db.tables.email_suppressions.push({ email: "owner@smith.example" });
    const res = await signUpGarage(form());
    expect(res).toEqual({ error: expect.stringMatching(/bounced/) });
    expect(db.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it("undoes the whole sign-up and says so when the email can't be sent", async () => {
    vi.mocked(sendOrgWelcomeEmail).mockResolvedValueOnce({ ok: false, error: "Resend said no" });
    const res = await signUpGarage(form());
    expect(res).toEqual({ error: expect.stringMatching(/couldn't send the confirmation email.*wasn't created/) });
    nothingCreated();
    expect(db.admin.rpc).not.toHaveBeenCalledWith("seed_default_inspection_template", expect.anything());
  });

  it("frees the subdomain so the same sign-up can be retried", async () => {
    vi.mocked(sendOrgWelcomeEmail).mockResolvedValueOnce({ ok: false, error: "Resend said no" });
    await signUpGarage(form());
    expect(await signUpGarage(form())).toMatchObject({ checkEmail: true });
    expect(db.tables.organizations).toHaveLength(1);
  });
});
