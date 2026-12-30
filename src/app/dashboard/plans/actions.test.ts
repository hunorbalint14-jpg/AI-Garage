import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// Cancelling a plan straight away refunds what was paid in minus what was used.
// It read the payment from a field Stripe had removed from invoices, so every
// refund was £0. stripe-contract/ checks the same path against Stripe itself.

const stripeFake = vi.hoisted(() => ({
  subscriptions: { cancel: vi.fn() },
  invoices: { list: vi.fn() },
  refunds: { create: vi.fn() },
  checkout: { sessions: { create: vi.fn() } },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/portal-auth", () => ({
  getPortalContext: vi.fn(async () => ({ location: { organization: { id: "o_1" } }, customer: { id: "c_1" } })),
}));
vi.mock("@/lib/stripe", () => ({ stripe: stripeFake, tenantOrigin: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { cancelSubscriptionWithRefund, subscribeToPlan } = await import("./actions");

const invoice = (id: string, pence: number, status = "paid") => ({
  id,
  payments: { data: [{ invoice: id, status, amount_paid: pence, payment: { type: "payment_intent", payment_intent: `pi_${id}` } }] },
});
const refunds = () => stripeFake.refunds.create.mock.calls.map(([p]) => [p.payment_intent, p.amount]);

beforeEach(() => {
  vi.clearAllMocks();
  stripeFake.refunds.create.mockResolvedValue({ id: "re_1" });
  const db = createTableFake({
    organizations: [{ id: "o_1", stripe_account_id: "acct_1" }],
    plan_subscriptions: [{ id: "ps_1", stripe_subscription_id: "sub_1", customer_id: "c_1", paid_in_pence: 3000 }],
    plan_service_usage: [{ plan_subscription_id: "ps_1", walk_in_pence: 1000, status: "consumed" }],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

describe("cancelSubscriptionWithRefund", () => {
  it("refunds the unspent balance, newest payment first", async () => {
    stripeFake.invoices.list.mockResolvedValue({ data: [invoice("new", 1500), invoice("old", 1500)] });
    expect(await cancelSubscriptionWithRefund("ps_1")).toEqual({ success: true, refundedPence: 2000 });
    expect(refunds()).toEqual([["pi_new", 1500], ["pi_old", 500]]);
    // Without this Stripe leaves the payments off the invoice.
    expect(stripeFake.invoices.list.mock.calls[0][0].expand).toEqual(["data.payments"]);
  });

  it("skips a payment that never completed and logs the shortfall", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    stripeFake.invoices.list.mockResolvedValue({ data: [invoice("canceled", 1500, "canceled"), invoice("old", 1500)] });
    expect(await cancelSubscriptionWithRefund("ps_1")).toEqual({ success: true, refundedPence: 1500 });
    expect(refunds()).toEqual([["pi_old", 1500]]);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("not fully refunded"), expect.objectContaining({ shortPence: 500 }));
    error.mockRestore();
  });
});

describe("subscribeToPlan", () => {
  // The plan left the page when a card failed, so customers could buy it again
  // while Stripe was still retrying the first one.
  it.each(["active", "past_due", "unpaid"])("refuses a second subscription while the first is %s", async (status) => {
    const db = createTableFake({
      service_plans: [{ id: "sp_1", organization_id: "o_1", active: true, price_monthly_pence: 1999 }],
      plan_subscriptions: [{ id: "ps_1", customer_id: "c_1", service_plan_id: "sp_1", status }],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await subscribeToPlan("sp_1", "month")).toEqual({ error: expect.stringContaining("already have this plan") });
  });

  it("lets a customer come back after cancelling", async () => {
    const db = createTableFake({
      service_plans: [{ id: "sp_1", organization_id: "o_1", active: true, price_monthly_pence: 1999 }],
      plan_subscriptions: [{ id: "ps_1", customer_id: "c_1", service_plan_id: "sp_1", status: "canceled" }],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    // Past the check: the next thing it needs is the garage's Stripe account.
    expect(await subscribeToPlan("sp_1", "month")).toEqual({ error: expect.stringContaining("online payments") });
  });

  it.each([
    ["starter", null, 2],
    ["pro", "active", 1],
    ["growth", "active", undefined],
    ["growth", "canceled", 2],
  ])("charges the fee advertised for %s (%s)", async (tenant_plan, tenant_subscription_status, fee) => {
    const db = createTableFake({
      service_plans: [{ id: "sp_1", organization_id: "o_1", active: true, price_monthly_pence: 1999, stripe_price_monthly_id: "price_1" }],
      plan_subscriptions: [],
      organizations: [{ id: "o_1", stripe_account_id: "acct_1", stripe_charges_enabled: true, tenant_plan, tenant_subscription_status }],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    stripeFake.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://pay.test" });
    expect(await subscribeToPlan("sp_1", "month")).toEqual({ url: "https://pay.test" });
    expect(stripeFake.checkout.sessions.create.mock.calls[0][0].subscription_data.application_fee_percent).toBe(fee);
  });
});
