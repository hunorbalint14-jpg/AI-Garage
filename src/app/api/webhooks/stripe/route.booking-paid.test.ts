import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// Stripe sends two events for one paid booking, in either order. On the live
// site payment_intent.succeeded came first, confirmed the booking, and nobody
// was told (#784, #810).

const constructEvent = vi.fn();
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: (work: unknown) => work }));
vi.mock("@/lib/stripe", () => ({ stripe: { webhooks: { constructEvent } } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/platform/webhooks", () => ({ recordWebhookDelivery: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/booking-invoice", () => ({ generateInvoiceForPaidBooking: vi.fn() }));
vi.mock("@/lib/accounting/sync", () => ({ pushPaymentToAccounting: vi.fn() }));
vi.mock("@/lib/booking-messages", () => ({ tellCustomer: vi.fn(), tellGarage: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { tellCustomer, tellGarage } = await import("@/lib/booking-messages");
const { POST } = await import("./route");

const metadata = { booking_id: "b_1", buyer_agreed: "1" };
const intent = { type: "payment_intent.succeeded", object: { id: "pi_1", amount_received: 5500, metadata } };
const checkout = {
  type: "checkout.session.completed",
  object: { id: "cs_1", mode: "payment", payment_status: "paid", payment_intent: "pi_1", amount_total: 5500, metadata },
};

let db: ReturnType<typeof createTableFake>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  vi.spyOn(console, "log").mockImplementation(() => {});
  const location = { stripe_account_id: null, organization: { stripe_account_id: "acct_1" } };
  db = createTableFake({
    stripe_webhook_events: [],
    locations: [{ id: "l_1", ...location }],
    bookings: [{ id: "b_1", location_id: "l_1", location, status: "payment_pending", paid_at: null }],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});
afterEach(() => vi.unstubAllEnvs());

it.each([
  ["the payment event first", [intent, checkout]],
  ["the checkout event first", [checkout, intent]],
])("tells the customer and the garage once, with %s", async (_order, events) => {
  for (const { type, object } of events) {
    constructEvent.mockReturnValue({ id: `evt_${type}`, type, livemode: false, account: "acct_1", data: { object } });
    const res = await POST(
      new Request("https://app.example/api/webhooks/stripe", { method: "POST", headers: { "stripe-signature": "s" }, body: "{}" }) as never,
    );
    expect(res.status).toBe(200);
    // The messages read the saved booking, so it must be complete by now.
    expect(db.tables.bookings[0]).toMatchObject({ status: "scheduled", paid_amount_pence: 5500, buyer_agreed_at: expect.any(String) });
  }
  expect(vi.mocked(tellCustomer).mock.calls).toEqual([["b_1", "confirmed"]]);
  expect(vi.mocked(tellGarage).mock.calls).toEqual([["b_1", "new"]]);
});
