import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #62: an account_balance checkout bound only its organisation
// to the paying Stripe account. A tenant could create a session on their own
// account with another garage's customer_id (or branch) in the metadata and
// settle that garage's invoices with money paid to themselves.

const constructEvent = vi.fn();
vi.mock("@/lib/stripe", () => ({ stripe: { webhooks: { constructEvent } } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/stripe-payment-binding", () => ({ paymentIsBound: vi.fn(async () => true) }));
vi.mock("@/lib/account-payments", () => ({
  applyAccountPayment: vi.fn(async () => ({ paymentId: "pay_1", allocatedTo: 1, unallocated: 0 })),
}));
vi.mock("@/lib/platform/webhooks", () => ({ recordWebhookDelivery: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/booking-invoice", () => ({ generateInvoiceForPaidBooking: vi.fn() }));
vi.mock("@/lib/accounting/sync", () => ({
  pushCreditNoteToAccounting: vi.fn(),
  pushPaymentToAccounting: vi.fn(),
  pushPayoutToAccounting: vi.fn(),
}));
vi.mock("@/lib/quote-deposit", () => ({ applyQuoteDeposit: vi.fn() }));
vi.mock("@/lib/quote-apply", () => ({ applyStandaloneQuoteDeposit: vi.fn() }));
vi.mock("@/lib/credit-notes", () => ({ recordRefundCreditNote: vi.fn(), recomputeInvoiceRefundStatus: vi.fn() }));
vi.mock("@/lib/service-plans", () => ({ recordSubscriptionFromStripe: vi.fn() }));
vi.mock("@/lib/tenant-plans", () => ({ recordTenantSubscription: vi.fn() }));
vi.mock("@/lib/subscription-receipts", () => ({
  sendTenantSubscriptionReceipt: vi.fn(),
  sendServicePlanReceipt: vi.fn(),
}));
vi.mock("@/lib/plan-funding", () => ({ decidePlanFunding: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { applyAccountPayment } = await import("@/lib/account-payments");
const { paymentIsBound } = await import("@/lib/stripe-payment-binding");
const { POST } = await import("./route");

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const db = createTableFake({
    stripe_webhook_events: [],
    payments: [],
    customers: [
      { id: "c_own", organization_id: "o_attacker" },
      { id: "c_victim", organization_id: "o_victim" },
    ],
    locations: [
      { id: "l_own", organization_id: "o_attacker" },
      { id: "l_victim", organization_id: "o_victim" },
    ],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

async function deliver(meta: { customer_id: string; location_id: string }) {
  constructEvent.mockReturnValue({
    id: `evt_${meta.customer_id}_${meta.location_id}`,
    type: "checkout.session.completed",
    account: "acct_attacker",
    data: {
      object: {
        id: "cs_1",
        payment_status: "paid",
        amount_total: 5000,
        metadata: { kind: "account_balance", organization_id: "o_attacker", ...meta },
      },
    },
  });
  const res = await POST(
    new Request("https://app.example/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "sig" },
      body: "{}",
    }) as never,
  );
  expect(res.status).toBe(200);
}

describe("stripe webhook: account_balance checkout", () => {
  it("records a payment for the paying garage's own customer and branch", async () => {
    await deliver({ customer_id: "c_own", location_id: "l_own" });
    expect(paymentIsBound).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: "organization", id: "o_attacker" }));
    expect(applyAccountPayment).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ organizationId: "o_attacker", customerId: "c_own", locationId: "l_own", amount: 50 }),
    );
  });

  it("refuses another garage's customer named in the metadata", async () => {
    await deliver({ customer_id: "c_victim", location_id: "l_own" });
    expect(applyAccountPayment).not.toHaveBeenCalled();
  });

  it("refuses another garage's branch named in the metadata", async () => {
    await deliver({ customer_id: "c_own", location_id: "l_victim" });
    expect(applyAccountPayment).not.toHaveBeenCalled();
  });
});
