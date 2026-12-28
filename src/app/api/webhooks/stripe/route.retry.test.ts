import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// Issue #740: a payment whose save failed was acknowledged, so Stripe never
// sent it again and the invoice stayed unpaid.

const constructEvent = vi.fn();
vi.mock("@/lib/stripe", () => ({ stripe: { webhooks: { constructEvent } } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/platform/webhooks", () => ({ recordWebhookDelivery: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/booking-invoice", () => ({ generateInvoiceForPaidBooking: vi.fn() }));
vi.mock("@/lib/accounting/sync", () => ({ pushPaymentToAccounting: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { POST } = await import("./route");

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
let db: ReturnType<typeof createTableFake>;
let updatesFail = false;

function setup(events: Record<string, unknown>[] = []) {
  db = createTableFake({
    stripe_webhook_events: events,
    locations: [{ id: "l_1", organization: { stripe_account_id: "acct_1" } }],
    invoices: [{ id: "i_1", location_id: "l_1", total: 120, amount_paid: 0, status: "sent" }],
  });
  const from = (table: string) => {
    const chain = db.admin.from(table) as Record<string, (...a: unknown[]) => unknown>;
    if (table === "stripe_webhook_events") {
      const insert = chain.insert;
      // The primary key on the event id.
      chain.insert = (row) =>
        db.tables.stripe_webhook_events.some((e) => e.id === (row as { id: string }).id)
          ? Promise.resolve({ error: { code: "23505", message: "duplicate" } })
          : insert(row);
    }
    if (table === "invoices" && updatesFail) {
      chain.update = () => {
        const failed: Record<string, unknown> = {
          then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { message: "db down" } }).then(ok),
        };
        failed.eq = failed.in = failed.select = () => failed;
        return failed as never;
      };
    }
    return chain;
  };
  vi.mocked(createAdminClient).mockReturnValue({ ...db.admin, from } as never);
}

beforeEach(() => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_test");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  updatesFail = false;
});
afterEach(() => vi.unstubAllEnvs());

async function deliver() {
  constructEvent.mockReturnValue({
    id: "evt_1",
    type: "payment_intent.succeeded",
    livemode: false,
    account: "acct_1",
    data: { object: { id: "pi_1", amount_received: 12000, metadata: { invoice_id: "i_1" } } },
  });
  const res = await POST(
    new Request("https://app.example/api/webhooks/stripe", { method: "POST", headers: { "stripe-signature": "s" }, body: "{}" }) as never,
  );
  return res.status;
}

describe("stripe webhook retries", () => {
  it("asks Stripe to send a payment again when saving it fails, then applies it", async () => {
    setup();
    updatesFail = true;
    expect(await deliver()).toBe(500);
    expect(db.tables.stripe_webhook_events).toEqual([]);
    updatesFail = false;
    expect(await deliver()).toBe(200);
    expect(db.tables.invoices[0].status).toBe("paid");
  });

  it("ignores a repeat of a finished event", async () => {
    setup([{ id: "evt_1", received_at: minutesAgo(60), processed_at: minutesAgo(60) }]);
    expect(await deliver()).toBe(200);
    expect(db.tables.invoices[0].status).toBe("sent");
  });

  it("doesn't run alongside an unfinished one, and doesn't tell Stripe it's done", async () => {
    setup([{ id: "evt_1", received_at: minutesAgo(1) }]);
    expect(await deliver()).toBe(409);
    expect(db.tables.invoices[0].status).toBe("sent");
  });

  it("takes over an event whose run died part-way", async () => {
    setup([{ id: "evt_1", received_at: minutesAgo(10) }]);
    expect(await deliver()).toBe(200);
    expect(db.tables.invoices[0].status).toBe("paid");
  });
});
