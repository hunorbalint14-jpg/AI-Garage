import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContextMember } from "@/test/helpers/staff-context-mock";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/stripe", () => ({
  stripe: {
    accounts: { create: vi.fn(), retrieve: vi.fn() },
    accountLinks: { create: vi.fn() },
    v2: { core: { accounts: { create: vi.fn() } } },
  },
  publicOrigin: vi.fn(() => "https://x"),
  connectOnboardingUrls: vi.fn(() => ({ refresh_url: "https://x/r", return_url: "https://x/t" })),
}));
vi.mock("@/lib/stripe-connect-alert", () => ({ reportStripeConnectFailure: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: vi.fn(async () => ({ set: vi.fn() })) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { stripe } = await import("@/lib/stripe");
const { reportStripeConnectFailure } = await import("@/lib/stripe-connect-alert");
const { startStripeConnect, refreshStripeAccountStatus } = await import("./payments-actions");

beforeEach(() => vi.clearAllMocks());

describe.each([
  ["startStripeConnect", () => startStripeConnect()],
  ["refreshStripeAccountStatus", () => refreshStripeAccountStatus()],
])("%s denies without stripe_connect perm", (_name, run) => {
  it("returns Permission denied", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ stripe_connect: false }));
    expect(await run()).toEqual({ error: "Permission denied." });
  });
});

describe("startStripeConnect account creation", () => {
  function mockOrg(stripeAccountId: string | null) {
    const update = vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) }));
    const maybeSingle = vi.fn(async () => ({
      data: { id: "org-1", name: "Smith Motors", stripe_account_id: stripeAccountId },
    }));
    vi.mocked(createAdminClient).mockReturnValue({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }), update }),
    } as never);
    return update;
  }

  beforeEach(() => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ stripe_connect: true }));
    vi.mocked(stripe.accountLinks.create).mockResolvedValue({ url: "https://connect.stripe.com/x" } as never);
  });

  it("creates a v2 account with Stripe covering losses and collecting its own fees", async () => {
    const update = mockOrg(null);
    vi.mocked(stripe.v2.core.accounts.create).mockResolvedValue({ id: "acct_new" } as never);

    expect(await startStripeConnect()).toEqual({ url: "https://connect.stripe.com/x" });

    expect(stripe.accounts.create).not.toHaveBeenCalled();
    const params = vi.mocked(stripe.v2.core.accounts.create).mock.calls[0][0];
    expect(params).not.toHaveProperty("type");
    expect(params).toMatchObject({
      dashboard: "express",
      defaults: { responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
    });
    expect(update).toHaveBeenCalledWith({ stripe_account_id: "acct_new" });
    expect(stripe.accountLinks.create).toHaveBeenCalledWith(expect.objectContaining({ account: "acct_new" }));
  });

  it("reuses an account the garage already has", async () => {
    mockOrg("acct_old");
    expect(await startStripeConnect()).toEqual({ url: "https://connect.stripe.com/x" });
    expect(stripe.v2.core.accounts.create).not.toHaveBeenCalled();
    expect(stripe.accountLinks.create).toHaveBeenCalledWith(expect.objectContaining({ account: "acct_old" }));
  });

  it("alerts ops when Stripe refuses the account", async () => {
    const update = mockOrg(null);
    const refusal = new Error("legacy type field");
    vi.mocked(stripe.v2.core.accounts.create).mockRejectedValue(refusal);

    expect(await startStripeConnect()).toEqual({ error: "Stripe account create failed: legacy type field" });
    expect(update).not.toHaveBeenCalled();
    expect(reportStripeConnectFailure).toHaveBeenCalledWith(
      expect.objectContaining({ step: "account create", error: refusal }),
    );
  });

  it("alerts ops when Stripe refuses the onboarding link", async () => {
    mockOrg("acct_old");
    vi.mocked(stripe.accountLinks.create).mockRejectedValue(new Error("no link"));

    expect(await startStripeConnect()).toEqual({ error: "Stripe onboarding link failed: no link" });
    expect(reportStripeConnectFailure).toHaveBeenCalledWith(expect.objectContaining({ step: "onboarding link" }));
  });
});
