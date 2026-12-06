import { describe, it, expect, vi, beforeEach } from "vitest";

// AI Scan alert #65: a customer "Email link" must never create an account (an
// OTP sign-up made one the requester didn't have to own). And because an
// emailed sign-in link now replaces a password set before confirmation, an
// unconfirmed customer who knows their password gets a fresh confirmation
// link instead, which keeps it.

const signInWithOtp = vi.fn();
const signInWithPassword = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signInWithOtp, signInWithPassword, getUser: vi.fn() } }),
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
const { sendCustomerMagicLink, signInCustomer } = await import("./actions");

beforeEach(() => {
  vi.clearAllMocks();
  signInWithOtp.mockResolvedValue({ error: null });
});

describe("sendCustomerMagicLink", () => {
  it("never creates an account", async () => {
    expect(await sendCustomerMagicLink("cara@example.com")).toEqual({ ok: true });
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: "cara@example.com",
      options: expect.objectContaining({ shouldCreateUser: false }),
    });
  });

  it("answers an unknown address the same as a known one", async () => {
    signInWithOtp.mockResolvedValue({ error: { code: "otp_disabled", message: "Signups not allowed for otp" } });
    expect(await sendCustomerMagicLink("nobody@example.com")).toEqual({ ok: true });
  });

  it("still reports other failures", async () => {
    signInWithOtp.mockResolvedValue({ error: { code: "over_email_send_rate_limit", message: "Email rate limit exceeded" } });
    expect(await sendCustomerMagicLink("cara@example.com")).toEqual({ error: "Email rate limit exceeded" });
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
