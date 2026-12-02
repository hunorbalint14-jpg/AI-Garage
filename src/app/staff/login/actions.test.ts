import { describe, it, expect, vi, beforeEach } from "vitest";

// Every export of a "use server" file is a server action anyone can POST to.
// This file used to export getStaffTenantMagicLink(userId, email), which minted
// a login token for any email with no authentication (AI Scan alert #2). These
// tests pin the module's public surface and the root-domain handoff path.

const host = { value: "acme.ai-garage.test" };
const signInWithPassword = vi.fn();
const getUser = vi.fn();
const createStaffTenantHandoff = vi.fn();
const resendStaffConfirmation = vi.fn();
const enforceRateLimit = vi.fn();

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: host.value }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signInWithPassword, getUser } }),
}));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit,
  tooManyAttemptsError: () => ({ error: "Too many attempts." }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/tenant-data", () => ({ getCurrentTenant: async () => null }));
vi.mock("@/lib/staff-tenant-handoff", () => ({ createStaffTenantHandoff }));
vi.mock("@/lib/email-confirmation", async (importOriginal) => ({
  isEmailNotConfirmed: (await importOriginal<typeof import("@/lib/email-confirmation")>()).isEmailNotConfirmed,
  resendStaffConfirmation,
}));

const actions = await import("./actions");

beforeEach(() => {
  vi.clearAllMocks();
  signInWithPassword.mockResolvedValue({ error: null });
  getUser.mockResolvedValue({ data: { user: { id: "user-1", email: "mechanic@acme.test" } } });
  createStaffTenantHandoff.mockResolvedValue({ url: "https://acme.ai-garage.test/auth/handoff?token_hash=x" });
  resendStaffConfirmation.mockResolvedValue(true);
  enforceRateLimit.mockResolvedValue({ ok: true });
});

// Signup creates owners unconfirmed (AI Scan alert #1). A right password on an
// unconfirmed account means the confirmation link was lost or expired.
describe("signInStaff on an unconfirmed account", () => {
  const notConfirmed = { error: { code: "email_not_confirmed", message: "Email not confirmed" } };

  it("sends a fresh confirmation link and says so", async () => {
    signInWithPassword.mockResolvedValue(notConfirmed);
    const res = await actions.signInStaff("owner@acme.test", "pw");
    expect(resendStaffConfirmation).toHaveBeenCalledWith("owner@acme.test");
    expect(res).toEqual({ error: expect.stringMatching(/sent a new confirmation link to owner@acme\.test/) });
    expect(createStaffTenantHandoff).not.toHaveBeenCalled();
  });

  it("respects the email rate limit", async () => {
    signInWithPassword.mockResolvedValue(notConfirmed);
    enforceRateLimit.mockImplementation(async (bucket: string) => ({ ok: bucket !== "email", retryAfter: 60 }));
    const res = await actions.signInStaff("owner@acme.test", "pw");
    expect(resendStaffConfirmation).not.toHaveBeenCalled();
    expect(res).toEqual({ error: expect.stringMatching(/confirm your email first/i) });
  });

  it("doesn't send anything for an ordinary wrong password", async () => {
    signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials", message: "Invalid login credentials" } });
    expect(await actions.signInStaff("owner@acme.test", "nope")).toEqual({ error: "Invalid login credentials" });
    expect(resendStaffConfirmation).not.toHaveBeenCalled();
  });
});

describe("staff login server actions", () => {
  it("exposes only signInStaff as a server action", () => {
    expect(Object.keys(actions)).toEqual(["signInStaff"]);
  });

  it("on a tenant subdomain, signs in without minting a handoff token", async () => {
    host.value = "acme.ai-garage.test";
    expect(await actions.signInStaff("mechanic@acme.test", "pw")).toEqual({ url: "/staff/select-branch" });
    expect(createStaffTenantHandoff).not.toHaveBeenCalled();
  });

  it("on the root domain, mints the handoff only for the user the password just authenticated", async () => {
    host.value = "ai-garage.test";
    const result = await actions.signInStaff("mechanic@acme.test", "pw");
    expect(createStaffTenantHandoff).toHaveBeenCalledWith("user-1");
    expect(result).toEqual({ url: "https://acme.ai-garage.test/auth/handoff?token_hash=x" });
  });

  it("mints nothing when the password is wrong", async () => {
    host.value = "ai-garage.test";
    signInWithPassword.mockResolvedValue({ error: { message: "Invalid login credentials" } });
    expect(await actions.signInStaff("mechanic@acme.test", "nope")).toEqual({ error: "Invalid login credentials" });
    expect(createStaffTenantHandoff).not.toHaveBeenCalled();
  });
});
