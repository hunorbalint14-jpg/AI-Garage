import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #70: the signed-in portal approved or declined a quote past its
// expiry (the token path already refused). Approving one locks in old prices
// and can take a deposit on them.

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/portal-auth", async (importOriginal) => ({
  isQuoteExpired: (await importOriginal<typeof import("@/lib/portal-auth")>()).isQuoteExpired,
  getPortalContext: vi.fn(),
  requireOwnedQuote: vi.fn(),
}));
vi.mock("@/lib/quote-apply", () => ({ applyApprovedItems: vi.fn() }));
vi.mock("@/lib/quote-service", () => ({ getQuoteVatRate: vi.fn(async () => 20) }));
vi.mock("@/lib/deferred-work", () => ({ bankQuoteLines: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/staff-notifications", () => ({ createStaffNotification: vi.fn() }));
const createCheckout = vi.hoisted(() => vi.fn());
vi.mock("@/lib/stripe", () => ({ stripe: { checkout: { sessions: { create: createCheckout } } }, platformFeePence: vi.fn(), tenantOrigin: vi.fn() }));
vi.mock("@/lib/tenant-plans", () => ({ effectiveFeePercent: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { getPortalContext, requireOwnedQuote, isQuoteExpired } = await import("@/lib/portal-auth");
const { approveQuoteAsOwner, declineQuoteAsOwner } = await import("./actions");

const HOUR = 3_600_000;
const future = () => new Date(Date.now() + HOUR).toISOString();
const past = () => new Date(Date.now() - HOUR).toISOString();
const EXPIRED = { error: "This quote has expired. Contact the garage to renew it." };

// requireOwnedQuote's view of the quote, and the row the claim updates.
function setup(owned: string | null, row: string | null = owned) {
  const db = createTableFake({
    locations: [{ id: "l_1" }],
    quotes: [{ id: "q_1", location_id: "l_1", status: "pending", expires_at: row, total: 120, created_by: null }],
    quote_items: [{ id: "qi_1", quote_id: "q_1", quantity: 1, unit_price: 100 }],
    jobs: [],
    location_users: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  vi.mocked(getPortalContext).mockResolvedValue({ location: { id: "l_1" }, customer: { id: "c_1" } } as never);
  vi.mocked(requireOwnedQuote).mockResolvedValue({
    id: "q_1", source: "standalone", job_id: null, location_id: "l_1", customer_id: "c_1", status: "pending", expires_at: owned,
  });
  return db;
}
const quoteStatus = (db: ReturnType<typeof setup>) => db.tables.quotes[0].status;

beforeEach(() => vi.clearAllMocks());

describe("isQuoteExpired", () => {
  it("treats a quote with no expiry, or at or past it, as expired", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    expect(isQuoteExpired(null, now)).toBe(true);
    expect(isQuoteExpired("2026-12-05T11:59:59Z", now)).toBe(true);
    expect(isQuoteExpired("2026-12-05T12:00:00Z", now)).toBe(true);
    expect(isQuoteExpired("2026-12-05T12:00:01Z", now)).toBe(false);
  });
});

describe.each([
  ["approveQuoteAsOwner", () => approveQuoteAsOwner("q_1")],
  ["declineQuoteAsOwner", () => declineQuoteAsOwner("q_1", "Too dear")],
])("%s", (_name, respond) => {
  it("refuses a quote past its expiry, before the sweep has marked it", async () => {
    const db = setup(past());
    expect(await respond()).toEqual(EXPIRED);
    expect(db.writes).toEqual([]);
    expect(quoteStatus(db)).toBe("pending");
  });

  it("refuses a quote with no expiry", async () => {
    const db = setup(null);
    expect(await respond()).toEqual(EXPIRED);
    expect(quoteStatus(db)).toBe("pending");
  });

  it("claims nothing if the quote expires between the check and the claim", async () => {
    const db = setup(future(), past());
    expect(await respond()).toEqual({ error: "This quote has already been responded to." });
    expect(quoteStatus(db)).toBe("pending");
  });
});

describe("deposit minimum", () => {
  // The quote comes to £120 with VAT; the garage takes 25%.
  async function approveWithMinimum(min: number | null) {
    const db = setup(future());
    const org = { id: "o_1", name: "Smith Motors", stripe_account_id: "acct_1", stripe_charges_enabled: true, quote_deposit_pct: 25 };
    db.tables.organizations = [{ ...org, quote_deposit_min_total: min }];
    db.tables.locations = [{ id: "l_1", organization: org }];
    vi.mocked(getPortalContext).mockResolvedValue({ location: { id: "l_1", organization: { slug: "smith" } }, customer: { id: "c_1" } } as never);
    createCheckout.mockResolvedValue({ id: "cs_1", url: "https://stripe.test/pay" });
    return { result: await approveQuoteAsOwner("q_1"), quote: db.tables.quotes[0] };
  }

  it.each([null, 120])("takes the deposit with a minimum of %s", async (min) => {
    const { result, quote } = await approveWithMinimum(min);
    expect(result).toEqual({ success: true, depositUrl: "https://stripe.test/pay" });
    expect(createCheckout.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(3000);
    expect(quote).toMatchObject({ deposit_required: true, deposit_pct: 25, deposit_amount: 30 });
  });

  it("approves a smaller quote without one", async () => {
    const { result, quote } = await approveWithMinimum(120.01);
    expect(result).toEqual({ success: true });
    expect(createCheckout).not.toHaveBeenCalled();
    expect(quote).toMatchObject({ status: "approved", deposit_required: false, deposit_pct: null, deposit_amount: null });
  });
});

it("still lets the owner answer a quote that's in date", async () => {
  const declined = setup(future());
  expect(await declineQuoteAsOwner("q_1", "Too dear")).toEqual({ success: true });
  expect(quoteStatus(declined)).toBe("declined");

  const approved = setup(future());
  expect(await approveQuoteAsOwner("q_1")).toEqual({ success: true });
  expect(quoteStatus(approved)).toBe("approved");
});
