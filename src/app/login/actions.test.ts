import { describe, it, expect, vi, beforeEach } from "vitest";

// AI Scan alert #65: because an emailed sign-in link replaces a password set
// before confirmation (and never creates an account, see lib/sign-in-link), an
// unconfirmed customer who knows their password gets a fresh confirmation
// link instead, which keeps it.

const queued: (() => unknown)[] = [];
vi.mock("next/server", () => ({ after: (fn: () => unknown) => queued.push(fn) }));
vi.mock("@/lib/sign-in-link", () => ({ sendSignInLink: vi.fn() }));
const signInWithPassword = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signInWithPassword, getUser: vi.fn() } }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "smith-motors.localtest.me:3000" }) }));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(async () => ({ ok: true })),
  tooManyAttemptsError: () => ({ error: "Too many attempts." }),
}));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/tenant-data", () => ({ getCurrentTenant: vi.fn(async () => ({ organization: { id: "o_1" } })) }));
vi.mock("@/lib/email-confirmation", () => ({
  isEmailNotConfirmed: (e: { code?: string } | null) => e?.code === "email_not_confirmed",
  resendCustomerConfirmation: vi.fn(async () => true),
}));

const { enforceRateLimit } = await import("@/lib/rate-limit");
const { resendCustomerConfirmation } = await import("@/lib/email-confirmation");
const { sendSignInLink } = await import("@/lib/sign-in-link");
const { sendCustomerMagicLink, signInCustomer } = await import("./actions");

beforeEach(() => {
  vi.clearAllMocks();
  queued.length = 0;
});

describe("sendCustomerMagicLink", () => {
  it("answers before looking the account up, then sends from this garage", async () => {
    expect(await sendCustomerMagicLink(" Cara@Example.com ")).toEqual({ ok: true });
    expect(sendSignInLink).not.toHaveBeenCalled();
    await queued[0]();
    expect(sendSignInLink).toHaveBeenCalledWith("cara@example.com", {
      tenant: { organization: { id: "o_1" } },
      platformAdmin: false,
    });
  });

  it("sends nothing once rate-limited", async () => {
    vi.mocked(enforceRateLimit).mockResolvedValueOnce({ ok: false, retryAfter: 60 } as never);
    expect(await sendCustomerMagicLink("cara@example.com")).toEqual({ error: "Too many attempts." });
    expect(queued).toHaveLength(0);
  });
});

describe("signInCustomer on an unconfirmed account", () => {
  beforeEach(() => {
    signInWithPassword.mockResolvedValue({ error: { code: "email_not_confirmed", message: "Email not confirmed" } });
  });

  it("sends a fresh confirmation link from this garage", async () => {
    const res = await signInCustomer("cara@example.com", "a-long-password");
    expect(resendCustomerConfirmation).toHaveBeenCalledWith("cara@example.com", "o_1");
    expect(res).toEqual({ error: expect.stringMatching(/sent a new confirmation link to cara@example\.com/) });
  });

  it("sends nothing past the email rate limit", async () => {
    vi.mocked(enforceRateLimit)
      .mockResolvedValueOnce({ ok: true } as never) // login limiter
      .mockResolvedValueOnce({ ok: false, retryAfter: 60 } as never); // email limiter
    const res = await signInCustomer("cara@example.com", "a-long-password");
    expect(resendCustomerConfirmation).not.toHaveBeenCalled();
    expect(res).toEqual({ error: expect.stringMatching(/using the link we emailed you/) });
  });
});
