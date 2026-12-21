import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// A garage can limit deposits to quotes from a set value up. What counts is the
// total the customer approves, so unticking lines can take it under the minimum.

const createCheckout = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/quote-links", () => ({ verifyQuoteAccess: vi.fn(), tenantQuoteUrl: vi.fn(() => "https://smith.test/quote") }));
vi.mock("@/lib/stripe", () => ({
  stripe: { checkout: { sessions: { create: createCheckout } } },
  platformFeePence: vi.fn(() => 0),
  tenantOrigin: vi.fn(),
  publicOrigin: vi.fn(() => "https://smith.test"),
}));
vi.mock("@/lib/tenant-plans", () => ({ effectiveFeePercent: vi.fn() }));
vi.mock("@/lib/quote-service", () => ({ getQuoteVatRate: vi.fn(async () => 20) }));
vi.mock("@/lib/quote-apply", () => ({ applyApprovedItems: vi.fn(async () => ({ appliedIds: [] })), notifyStaffOfStandaloneDecision: vi.fn() }));
vi.mock("@/lib/deferred-work", () => ({ bankQuoteLines: vi.fn() }));
vi.mock("@/lib/work-auth", () => ({ recordQuoteAuthorisation: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/staff-notifications", () => ({ createStaffNotification: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { verifyQuoteAccess } = await import("@/lib/quote-links");
const { approveQuote } = await import("./actions");

// Two lines, £300 + £200 before VAT: £600 in all, £360 or £240 on their own.
function setup(source: "job" | "standalone", minTotal: number | null) {
  const org = { id: "o_1", slug: "smith", name: "Smith Motors", stripe_account_id: "acct_1", stripe_charges_enabled: true, quote_deposit_pct: 25 };
  const db = createTableFake({
    organizations: [{ ...org, quote_deposit_min_total: minTotal }],
    locations: [{ id: "l_1", slug: "smith", organization: org }],
    quotes: [{ id: "q_1", job_id: "j_1", location_id: "l_1", organization_id: "o_1", status: "pending", total: 600, created_by: null }],
    quote_items: [
      { id: "a", quote_id: "q_1", quantity: 1, unit_price: 300 },
      { id: "b", quote_id: "q_1", quantity: 2, unit_price: 100 },
    ],
    jobs: [{ id: "j_1", status: "open", customer: null, vehicle: null }],
    location_users: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  vi.mocked(verifyQuoteAccess).mockResolvedValue({ ok: true, quote: { id: "q_1", source, location_id: "l_1" } } as never);
  return db;
}

beforeEach(() => {
  vi.clearAllMocks();
  createCheckout.mockResolvedValue({ id: "cs_1", url: "https://stripe.test/pay" });
});

describe.each(["job", "standalone"] as const)("deposit on a %s quote", (source) => {
  it.each([
    ["no minimum", null, [], 15000],
    ["a total at the minimum", 600, [], 15000],
    ["ticked lines over the minimum", 300, ["a"], 9000],
  ])("is taken with %s", async (_name, min, picked, pence) => {
    const db = setup(source, min);
    expect(await approveQuote("q-1", "token", picked)).toEqual({ success: true, depositUrl: "https://stripe.test/pay" });
    expect(createCheckout.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(pence);
    expect(db.tables.quotes[0]).toMatchObject({ deposit_required: true, deposit_pct: 25, deposit_amount: pence / 100 });
  });

  it.each([
    ["a total under the minimum", 600.01, []],
    ["ticked lines under the minimum", 300, ["b"]],
  ])("isn't taken with %s", async (_name, min, picked) => {
    const db = setup(source, min);
    expect(await approveQuote("q-1", "token", picked)).toEqual({ success: true });
    expect(createCheckout).not.toHaveBeenCalled();
    expect(db.tables.quotes[0]).toMatchObject({ status: "approved", deposit_required: false, deposit_amount: null });
  });
});
