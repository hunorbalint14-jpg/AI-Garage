import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// 2026-12-21 SEV-1: the daily Stripe check paid a test account with metadata
// ids that aren't uuids ("i_1"). Postgres refused the lookup, the webhook
// answered 500, and Stripe kept retrying events that could never match.

const constructEvent = vi.fn();
vi.mock("@/lib/stripe", () => ({ stripe: { webhooks: { constructEvent } } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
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
vi.mock("@/lib/account-payments", () => ({ applyAccountPayment: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { recordSubscriptionFromStripe } = await import("@/lib/service-plans");
const { POST } = await import("./route");

const LOCATION = "11111111-1111-4111-8111-111111111111";
const INVOICE = "22222222-2222-4222-8222-222222222222";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const UUID_TABLES = ["invoices", "locations", "bookings", "quotes", "organizations"];

let db: ReturnType<typeof createTableFake>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = createTableFake({
    stripe_webhook_events: [],
    plan_subscriptions: [],
    locations: [{ id: LOCATION, organization: { stripe_account_id: "acct_garage" } }],
    invoices: [{ id: INVOICE, location_id: LOCATION, total: 120, status: "sent" }],
  });
  // Like Postgres, refuse a non-uuid id on uuid columns.
  const from = (table: string) => {
    const chain = db.admin.from(table) as Record<string, (...a: unknown[]) => unknown>;
    const eq = chain.eq;
    chain.eq = (col, val) => {
      if (col === "id" && UUID_TABLES.includes(table) && !UUID.test(String(val))) {
        chain.maybeSingle = async () => ({
          data: null,
          error: { code: "22P02", message: `invalid input syntax for type uuid: "${val}"` },
        });
      }
      return eq(col, val);
    };
    return chain;
  };
  vi.mocked(createAdminClient).mockReturnValue({ ...db.admin, from } as never);
});
afterEach(() => vi.unstubAllEnvs());

async function deliver(type: string, object: unknown, livemode = false) {
  constructEvent.mockReturnValue({
    id: `evt_${type}`,
    type,
    livemode,
    account: "acct_garage",
    created: Math.floor(Date.now() / 1000),
    data: { object },
  });
  const res = await POST(
    new Request("https://app.example/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": "sig" },
      body: "{}",
    }) as never,
  );
  return res.status;
}

const payment = (invoiceId: string) => ({ id: "pi_1", amount_received: 12000, metadata: { invoice_id: invoiceId } });
const planInvoice = (metadata: Record<string, string>) => ({
  amount_paid: 15000,
  parent: { subscription_details: { subscription: "sub_1", metadata } },
});

describe("stripe webhook: events that match nothing of ours", () => {
  it("acknowledges a payment whose invoice id isn't a uuid", async () => {
    expect(await deliver("payment_intent.succeeded", payment("i_1"))).toBe(200);
    expect(db.tables.invoices[0].status).toBe("sent");
  });

  it.each(["customer.subscription.updated", "customer.subscription.deleted"])(
    "acknowledges %s for a branch id that isn't a uuid",
    async (type) => {
      expect(await deliver(type, { id: "sub_1", status: "active", metadata: { location_id: "l_1" } })).toBe(200);
      expect(recordSubscriptionFromStripe).not.toHaveBeenCalled();
    },
  );

  it("acknowledges a subscription invoice that isn't one of our plans", async () => {
    expect(await deliver("invoice.paid", planInvoice({ location_id: "l_1" }))).toBe(200);
    expect(await deliver("invoice.paid", planInvoice({}))).toBe(200);
  });

  it("still asks Stripe to retry a real plan's invoice that arrives before its row", async () => {
    expect(await deliver("invoice.paid", planInvoice({ location_id: LOCATION }))).toBe(500);
  });
});

describe("stripe webhook: test-mode events", () => {
  it("never settles an invoice when we run on a live key", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_x");
    expect(await deliver("payment_intent.succeeded", payment(INVOICE), false)).toBe(200);
    expect(db.tables.invoices[0].status).toBe("sent");
    expect(await deliver("payment_intent.succeeded", payment(INVOICE), true)).toBe(200);
    expect(db.tables.invoices[0].status).toBe("paid");
  });

  it("are processed as usual on a test key", async () => {
    expect(await deliver("payment_intent.succeeded", payment(INVOICE))).toBe(200);
    expect(db.tables.invoices[0].status).toBe("paid");
  });
});
