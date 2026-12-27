import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// Issue #750: the quote is approved before its deposit is paid, so a customer
// who left Stripe's page had no way to pay.

const retrieve = vi.fn();
const create = vi.fn();
vi.mock("@/lib/stripe", () => ({
  stripe: { checkout: { sessions: { retrieve, create } } },
  platformFeePence: (p: number) => Math.round(p * 0.02),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { depositCheckout, unpaidDeposit } = await import("./quote-deposit-pay");

const urls = { success: "https://ok", cancel: "https://back" };

function setup(over: object = {}) {
  const db = createTableFake({
    quotes: [
      {
        id: "q_1",
        quote_type: "job",
        status: "approved",
        deposit_required: true,
        deposit_pct: 20,
        deposit_amount: 24,
        deposit_paid_at: null,
        stripe_checkout_session_id: "cs_old",
        job: { status: "open", vehicle: { registration: "AB12 CDE" } },
        location: { organization: { slug: "g", name: "Garage", stripe_account_id: "acct_1", stripe_charges_enabled: true } },
        ...over,
      },
    ],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  return db;
}

beforeEach(() => vi.clearAllMocks());

describe("a deposit left unpaid", () => {
  it.each([
    ["already paid", { deposit_paid_at: "2026-12-01" }],
    ["no deposit asked for", { deposit_required: false }],
    ["cancelled by the garage", { status: "cancelled" }],
    ["the job is finished", { job: { status: "invoiced", vehicle: null } }],
  ])("isn't payable: %s", async (_name, over) => {
    setup(over);
    expect(await unpaidDeposit("q_1")).toBeNull();
  });

  it("goes back to the payment page that is still open", async () => {
    setup();
    retrieve.mockResolvedValue({ status: "open", url: "https://stripe/old", payment_status: "unpaid" });
    expect(await depositCheckout((await unpaidDeposit("q_1"))!, urls)).toBe("https://stripe/old");
    expect(create).not.toHaveBeenCalled();
  });

  it("isn't taken twice when Stripe already has the money", async () => {
    setup();
    retrieve.mockResolvedValue({ status: "complete", url: null, payment_status: "paid" });
    expect(await depositCheckout((await unpaidDeposit("q_1"))!, urls)).toBe("paid");
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ["job", "quote_id"],
    ["standalone", "standalone_quote_id"],
  ])("gets a new page once the old one expired, that the webhook can match to its %s quote", async (quote_type, key) => {
    const db = setup({ quote_type });
    retrieve.mockResolvedValue({ status: "expired", url: null, payment_status: "unpaid" });
    create.mockResolvedValue({ id: "cs_new", url: "https://stripe/new" });
    expect(await depositCheckout((await unpaidDeposit("q_1"))!, urls)).toBe("https://stripe/new");
    expect(create.mock.calls[0][0]).toMatchObject({
      metadata: { [key]: "q_1" },
      line_items: [{ price_data: { unit_amount: 2400 } }],
    });
    expect(db.tables.quotes[0].stripe_checkout_session_id).toBe("cs_new");
  });
});
