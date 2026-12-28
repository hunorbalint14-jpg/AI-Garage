import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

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
  sendAiTopupReceipt: vi.fn(),
}));
vi.mock("@/lib/plan-funding", () => ({ decidePlanFunding: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendAiTopupReceipt } = await import("@/lib/subscription-receipts");
const { POST } = await import("./route");

type Entry = { organization_id: string; kind: string; amount: number; stripe_ref: string };
let ledger: Entry[];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  ledger = [];
  const db = createTableFake({ stripe_webhook_events: [], invoices: [], ai_topups: ledger });
  // The table's unique stripe_ref, which the fake doesn't enforce.
  const from = (table: string) => {
    const chain = db.admin.from(table);
    if (table !== "ai_topups") return chain;
    return Object.assign(chain, {
      insert: async (row: Entry) => {
        if (ledger.some((r) => r.stripe_ref === row.stripe_ref)) return { error: { code: "23505", message: "duplicate" } };
        ledger.push(row);
        return { error: null };
      },
    });
  };
  vi.mocked(createAdminClient).mockReturnValue({ ...db.admin, from } as never);
});

let events = 0;
async function deliver(type: string, object: unknown, account?: string) {
  constructEvent.mockReturnValue({ id: `evt_${events++}`, type, account, livemode: false, data: { object } });
  const res = await POST(
    new Request("https://app.example/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "sig" },
      body: "{}",
    }) as never,
  );
  return res.status;
}

const session = (over: Record<string, unknown> = {}) => ({
  id: "cs_1",
  payment_status: "paid",
  payment_intent: "pi_1",
  amount_total: 500,
  customer_details: { email: "owner@example.com" },
  metadata: { kind: "ai_topup", organization_id: "o_1", topup: "ai" },
  ...over,
});

describe("stripe webhook: AI top-ups", () => {
  it("adds a paid top-up and emails its receipt once, however often Stripe says so", async () => {
    expect(await deliver("checkout.session.completed", session())).toBe(200);
    expect(await deliver("checkout.session.completed", session())).toBe(200);
    expect(ledger).toEqual([
      { organization_id: "o_1", kind: "ai", amount: 200, price_pence: 500, stripe_ref: "pi_1" },
    ]);
    expect(sendAiTopupReceipt).toHaveBeenCalledTimes(1);
    expect(sendAiTopupReceipt).toHaveBeenCalledWith(expect.anything(), {
      organizationId: "o_1",
      name: "1,000 AI uses",
      pricePence: 500,
      email: "owner@example.com",
    });
  });

  it("ignores an unpaid session, and one from a garage's own Stripe account", async () => {
    await deliver("checkout.session.completed", session({ payment_status: "unpaid" }));
    await deliver("checkout.session.completed", session(), "acct_garage");
    expect(ledger).toEqual([]);
    expect(sendAiTopupReceipt).not.toHaveBeenCalled();
  });

  it("fails, so Stripe retries, when a paid top-up can't be matched", async () => {
    const metadata = { kind: "ai_topup", organization_id: "o_1", topup: "gone" };
    expect(await deliver("checkout.session.completed", session({ metadata }))).toBe(500);
  });

  it("takes the credit back once on a full refund", async () => {
    await deliver("checkout.session.completed", session());
    const charge = { id: "ch_1", payment_intent: "pi_1", amount_refunded: 500, refunded: true };
    await deliver("charge.refunded", charge, "acct_garage");
    expect(ledger).toHaveLength(1);
    await deliver("charge.refunded", charge);
    await deliver("charge.refunded", charge);
    expect(ledger.map((r) => r.amount)).toEqual([200, -200]);
  });
});
