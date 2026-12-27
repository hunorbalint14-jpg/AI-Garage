import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

const { create, retrieve } = vi.hoisted(() => ({ create: vi.fn(), retrieve: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/stripe", async (original) => ({
  ...(await original<typeof import("@/lib/stripe")>()),
  stripe: { checkout: { sessions: { create, retrieve } } },
  tenantOrigin: () => "https://garage.test",
}));
vi.mock("@/lib/service-plans", async (original) => ({
  ...(await original<typeof import("@/lib/service-plans")>()),
  getCustomerPlanState: vi.fn().mockResolvedValue(null),
}));

import { createAdminClient } from "@/lib/supabase/admin";
import { GET } from "./route";

const booking = {
  id: "b_1", status: "scheduled", paid_at: null, buyer_agreed_at: null as string | null, scheduled_at: "2027-01-05T10:00:00Z",
  stripe_checkout_session_id: null as string | null, type: "diagnostics", covered_by_plan: false, visit_postcode: "SM1 4AB", visit_fee: 36,
  customer: { email: "bea@example.test" }, vehicle: { registration: "AB19CDE" },
  service: { id: "s_1", name: "Inspection", price: 120, pre_purchase: true },
  location: { name: "Sutton", address: null, organization: { slug: "garage", name: "Test Garage", stripe_account_id: "acct_1", stripe_charges_enabled: true } },
};

async function open(values: object = {}) {
  const db = createTableFake({ bookings: [{ ...booking, ...values }] });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  const res = await GET(new Request("https://garage.test"), { params: Promise.resolve({ id: "b_1" }) });
  return { to: res.headers.get("location"), row: db.tables.bookings[0] };
}

beforeEach(() => {
  vi.clearAllMocks();
  create.mockResolvedValue({ id: "cs_new", url: "https://stripe.test/new" });
});

describe("the payment link", () => {
  it("charges a confirmed, unpaid inspection and its call-out fee, on the terms", async () => {
    const { to, row } = await open();
    expect(to).toBe("https://stripe.test/new");
    expect(row).toMatchObject({ status: "scheduled", stripe_checkout_session_id: "cs_new" });
    const [session, account] = create.mock.calls[0];
    expect(account).toEqual({ stripeAccount: "acct_1" });
    expect(session.line_items.map((l: { price_data: { unit_amount: number } }) => l.price_data.unit_amount)).toEqual([12000, 3600]);
    expect(session.metadata).toEqual({ booking_id: "b_1", buyer_agreed: "1" });
    expect(session.custom_text.submit.message).toContain("call-out fee isn't refunded");
  });

  it("doesn't ask for the terms again", async () => {
    await open({ buyer_agreed_at: "2027-01-01" });
    expect(create.mock.calls[0][0].metadata).toEqual({ booking_id: "b_1" });
    expect(create.mock.calls[0][0]).not.toHaveProperty("custom_text");
  });

  it("goes back to an open payment page, but not to one that only saved a card", async () => {
    const saved = { stripe_checkout_session_id: "cs_old" };
    retrieve.mockResolvedValue({ mode: "payment", status: "open", url: "https://stripe.test/old" });
    expect((await open(saved)).to).toBe("https://stripe.test/old");
    retrieve.mockResolvedValue({ mode: "setup", status: "open", url: "https://stripe.test/card", amount_total: null });
    expect((await open(saved)).to).toBe("https://stripe.test/new");
  });

  it("never charges twice, or for a booking that's cancelled or started", async () => {
    expect((await open({ paid_at: "2027-01-01" })).to).toBe("https://garage.test/book/b_1/paid");
    retrieve.mockResolvedValue({ mode: "payment", status: "complete", payment_status: "paid" });
    expect((await open({ stripe_checkout_session_id: "cs_old" })).to).toBe("https://garage.test/book/b_1/paid");
    expect((await open({ status: "cancelled" })).to).toBe("https://garage.test/book");
    expect((await open({ status: "in_progress" })).to).toBe("https://garage.test/book");
    expect(create).not.toHaveBeenCalled();
  });

  it("still reopens a booking waiting for payment, at its original amount", async () => {
    retrieve.mockResolvedValue({ mode: "payment", status: "expired", payment_status: "unpaid", amount_total: 14000 });
    await open({ status: "payment_pending", stripe_checkout_session_id: "cs_old" });
    expect(create.mock.calls[0][0].payment_intent_data.application_fee_amount).toBeGreaterThan(0);
    expect(create.mock.calls[0][0].line_items.map((l: { price_data: { unit_amount: number } }) => l.price_data.unit_amount)).toEqual([10400, 3600]);
  });
});
