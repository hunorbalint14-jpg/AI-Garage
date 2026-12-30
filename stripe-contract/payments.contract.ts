import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { closeTestGarage, createTestGarage, findChargeableTestGarage } from "./test-garage";

// Runs the app's own payment and refund code against Stripe TEST MODE. Only the
// database, sessions and outgoing messages are faked, so what Stripe gets here
// is what it gets in production.
//
// Not covered: the customer typing a card into Stripe's hosted page (Stripe
// blocks robots there). Payments are made straight through the API instead.

const portal = vi.hoisted(() => ({ context: {} as Record<string, unknown>, quote: {} as Record<string, unknown> }));
const requestHeaders = vi.hoisted(() => new Headers({ "x-tenant-slug": "contract-check" }));

// after() needs a request; here just run what it is given.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: unknown) => (typeof task === "function" ? task() : task),
}));
vi.mock("@/lib/booking-messages", () => ({ tellCustomer: vi.fn(), tellGarage: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u_1", email: "customer@example.com" } } }) },
  })),
}));
vi.mock("@/lib/portal-auth", () => ({
  getPortalContext: vi.fn(async () => portal.context),
  requireOwnedQuote: vi.fn(async () => portal.quote),
  isQuoteExpired: () => false,
}));
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/quote-links", () => ({
  verifyQuoteAccess: vi.fn(async () => ({ ok: true, quote: portal.quote })),
  tenantQuoteUrl: () => "https://contract-check.example.com/quote/q-1",
}));
vi.mock("@/lib/plan-invites", () => ({
  verifyPlanInviteAccess: vi.fn(async () => ({
    ok: true,
    invite: { id: "pi_1", service_plan_id: "plan_1", location_id: "l_1", customer_id: "c_1" },
  })),
}));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => requestHeaders) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirected to ${url}`);
  },
}));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(), tenantPortalUrl: () => "https://contract-check.example.com" }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/staff-notifications", () => ({ createStaffNotification: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ enforceRateLimit: vi.fn(async () => ({ ok: true })), tooManyAttemptsError: vi.fn() }));
vi.mock("@/lib/bay-availability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bay-availability")>()),
  bayCapacityAt: vi.fn(async () => ({ available: true })),
}));
vi.mock("@/lib/location-hours-check", () => ({ checkLocationHoursAt: vi.fn(async () => ({ message: null })) }));
vi.mock("@/lib/quote-service", () => ({ getQuoteVatRate: vi.fn(async () => 20) }));
vi.mock("@/lib/quote-apply", () => ({ applyApprovedItems: vi.fn(), notifyQuoteDecision: vi.fn(), whyNotAdded: vi.fn() }));
vi.mock("@/lib/work-auth", () => ({ recordQuoteAuthorisation: vi.fn() }));
vi.mock("@/lib/deferred-work", () => ({ bankQuoteLines: vi.fn() }));
vi.mock("@/lib/document-numbers", () => ({ nextDocumentNumber: vi.fn(async () => ({ number: "CN-0001" })) }));
vi.mock("@/lib/accounting/sync", () => ({
  pushInvoiceToAccounting: vi.fn(),
  pushPaymentToAccounting: vi.fn(),
  pushCreditNoteToAccounting: vi.fn(async () => undefined),
  voidInvoiceInAccounting: vi.fn(),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { requireStaffContext } = await import("@/lib/staff-context");
const { stripe, platformFeePence } = await import("@/lib/stripe");
const { recordSubscriptionFromStripe } = await import("@/lib/service-plans");
const { TIERS } = await import("@/lib/tenant-plans");

const EMAIL = "customer@example.com";
const HOUR = 3_600_000;
// New each run: Stripe remembers the refund keys made from it for a day.
const INVOICE = `i_${Date.now()}`;
// Midday on a weekday: always inside the default opening hours.
const weekday = new Date(Date.now() + 48 * HOUR);
while (weekday.getUTCDay() === 0 || weekday.getUTCDay() === 6) weekday.setUTCDate(weekday.getUTCDate() + 1);
const SCHEDULED_AT = `${weekday.toISOString().slice(0, 10)}T12:00`;

let onGarage: { stripeAccount: string };
let db: ReturnType<typeof createTableFake>;

// One garage, one customer. The fake ignores select strings, so embedded rows
// sit on the row that embeds them.
function setup(accountId: string) {
  onGarage = { stripeAccount: accountId };
  const organization = {
    id: "o_1",
    slug: "contract-check",
    name: "Contract Check Garage",
    phone: null,
    stripe_account_id: accountId,
    stripe_charges_enabled: true,
    tenant_plan: "starter",
    tenant_subscription_status: null,
    tenant_current_period_end: null,
    tenant_trial_end: null,
    quote_deposit_pct: 25,
    quote_deposit_min_total: null,
    no_show_fee_pence: 2500,
    primary_location_id: "l_1",
  };
  const branch = { id: "l_1", organization_id: "o_1", slug: "contract-check", name: "Main", address: "1 Test Street" };
  const customer = {
    id: "c_1",
    organization_id: "o_1",
    user_id: "u_1",
    full_name: "Test Customer",
    email: EMAIL,
    phone: null,
    preferred_location_id: "l_1",
    account_customer: true,
  };
  db = createTableFake({
    organizations: [{ ...organization, locations: [branch] }],
    locations: [{ ...branch, organization }],
    customers: [customer],
    services: [
      { id: "s_paid", location_id: "l_1", name: "Full service", category: "service", price: 180, pre_purchase: false },
      { id: "s_free", location_id: "l_1", name: "Quick check", category: "service", price: 0, pre_purchase: false },
    ],
    invoices: [
      {
        id: INVOICE,
        invoice_number: "INV-0001",
        location_id: "l_1",
        customer_id: "c_1",
        status: "sent",
        total: 120,
        vat_rate: 20,
        amount_paid: 0,
        customer,
        location: { ...branch, organization },
      },
    ],
    quotes: [
      { id: "q_1", job_id: "j_1", location_id: "l_1", status: "pending", total: 600, created_by: null, expires_at: new Date(Date.now() + HOUR).toISOString() },
    ],
    quote_items: [{ id: "qi_1", quote_id: "q_1", quantity: 1, unit_price: 500 }],
    jobs: [{ id: "j_1", status: "open", customer, vehicle: { registration: "AB12CDE" } }],
    service_plans: [
      {
        id: "plan_1",
        organization_id: "o_1",
        location_id: "l_1",
        name: "Care plan",
        description: "Contract check",
        price_monthly_pence: 1500,
        price_annual_pence: 15000,
        stripe_product_id: null,
        stripe_price_monthly_id: null,
        stripe_price_annual_id: null,
        active: true,
      },
    ],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  vi.mocked(requireStaffContext).mockResolvedValue(
    mockStaffContext({
      organization: { id: "o_1", slug: "contract-check", name: "Contract Check Garage", primary_location_id: "l_1" },
      location: { id: "l_1", slug: "contract-check", name: "Main", live_at: "2026-01-01T00:00:00Z" },
    }),
  );
  portal.context = { organization, location: { ...branch, organization }, customer };
  portal.quote = { id: "q_1", source: "job", job_id: "j_1", location_id: "l_1", status: "pending", total: 600 };
}

const CHECKOUT_URL = /^https:\/\/checkout\.stripe\.com\//;

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
}

// The session the app stored on the row it was paying for.
function storedSession(table: string) {
  const id = db.tables[table].at(-1)?.stripe_checkout_session_id;
  expect(id, `no Checkout session was saved on ${table}`).toMatch(/^cs_test_/);
  return stripe.checkout.sessions.retrieve(id as string, {}, onGarage);
}

function payByCard(amount: number, metadata: Record<string, string>) {
  return stripe.paymentIntents.create(
    {
      amount,
      currency: "gbp",
      payment_method: "pm_card_bypassPending",
      allowed_payment_method_types: ["card"],
      confirm: true,
      application_fee_amount: platformFeePence(amount),
      metadata,
    },
    onGarage,
  );
}

describe("Checkout pages open", () => {
  let accountId: string | undefined;
  beforeAll(async () => {
    accountId = (await createTestGarage()).id;
  });
  afterAll(() => closeTestGarage(accountId));
  beforeEach(() => setup(accountId!));

  it("invoice pay link", async () => {
    const { GET } = await import("@/app/pay/[id]/route");
    const res = await GET(new Request(`https://example.com/pay/${INVOICE}`) as never, { params: Promise.resolve({ id: INVOICE }) });
    expect(res.headers.get("location")).toMatch(CHECKOUT_URL);
    expect(await storedSession("invoices")).toMatchObject({
      mode: "payment",
      amount_total: 12000,
      currency: "gbp",
      payment_status: "unpaid",
      metadata: { invoice_id: INVOICE },
    });
  });

  it("booking on the public site, then reopening its payment link", async () => {
    const { submitWidgetBooking } = await import("@/app/book/actions");
    const res = await submitWidgetBooking(
      form({ fullName: "Test Customer", email: EMAIL, serviceId: "s_paid", scheduledAt: SCHEDULED_AT }),
    );
    expect(res).toMatchObject({ success: true, paymentUrl: expect.stringMatching(CHECKOUT_URL) });
    const booking = db.tables.bookings[0];
    const first = await storedSession("bookings");
    expect(first).toMatchObject({ amount_total: 18000, metadata: { booking_id: booking.id } });

    const { GET } = await import("@/app/book/[id]/pay/route");
    Object.assign(booking, { location: db.tables.locations[0], customer: { email: EMAIL }, service: { name: "Full service" } });
    const reopen = async () =>
      (await GET(new Request("https://example.com"), { params: Promise.resolve({ id: booking.id as string }) })).headers.get("location");
    expect(await reopen()).toBe(first.url);

    await stripe.checkout.sessions.expire(first.id, {}, onGarage);
    expect(await reopen()).toMatch(CHECKOUT_URL);
    const second = await storedSession("bookings");
    expect(second.id).not.toBe(first.id);
    expect(second).toMatchObject({ amount_total: 18000, metadata: { booking_id: booking.id } });
  });

  it("booking from the customer dashboard", async () => {
    const { requestBooking } = await import("@/app/dashboard/book/actions");
    const res = await requestBooking(form({ serviceId: "s_paid", scheduledAt: SCHEDULED_AT }));
    expect(res).toMatchObject({ success: true, paymentUrl: expect.stringMatching(CHECKOUT_URL) });
    expect(await storedSession("bookings")).toMatchObject({ amount_total: 18000 });
  });

  it("account balance", async () => {
    const { payBalanceCheckout } = await import("@/app/dashboard/account/actions");
    await expect(payBalanceCheckout()).rejects.toThrow("redirected to https://checkout.stripe.com/");
  });

  it.each([
    ["job", "quote_id"],
    ["standalone", "standalone_quote_id"],
  ])("deposit on a %s quote, from the link and from the dashboard", async (source, metaKey) => {
    Object.assign(portal.quote, { source });
    const expected = { amount_total: 15000, metadata: { [metaKey]: "q_1" } };

    const { approveQuote } = await import("@/app/quote/[slug]/actions");
    expect(await approveQuote("q-1", "token", [])).toMatchObject({ depositUrl: expect.stringMatching(CHECKOUT_URL) });
    expect(await storedSession("quotes")).toMatchObject(expected);

    db.tables.quotes[0].status = "pending";
    db.tables.quotes[0].stripe_checkout_session_id = null;
    const { approveQuoteAsOwner } = await import("@/app/dashboard/quotes/actions");
    expect(await approveQuoteAsOwner("q_1")).toMatchObject({ depositUrl: expect.stringMatching(CHECKOUT_URL) });
    expect(await storedSession("quotes")).toMatchObject(expected);
  });

  it("saving a card against no-shows", async () => {
    const { submitWidgetBooking } = await import("@/app/book/actions");
    const res = await submitWidgetBooking(
      form({ fullName: "Test Customer", email: EMAIL, serviceId: "s_free", scheduledAt: SCHEDULED_AT }),
    );
    expect(res).toMatchObject({ success: true, paymentUrl: expect.stringMatching(CHECKOUT_URL) });
    const session = await storedSession("bookings");
    expect(session).toMatchObject({ mode: "setup", metadata: { kind: "no_show_card" } });
    expect(session.setup_intent).toBeTruthy();
  });

  it("service plan, from a staff invite and from the dashboard", async () => {
    const { acceptPlanInvite } = await import("@/app/plan/[slug]/actions");
    expect(await acceptPlanInvite("plan", "token", "month")).toEqual({ url: expect.stringMatching(CHECKOUT_URL) });
    const { subscribeToPlan } = await import("@/app/dashboard/plans/actions");
    expect(await subscribeToPlan("plan_1", "year")).toEqual({ url: expect.stringMatching(CHECKOUT_URL) });
  });
});

describe("money moves", () => {
  let accountId: string;
  beforeAll(async () => {
    accountId = await findChargeableTestGarage();
  });
  beforeEach(() => setup(accountId));

  it("takes an invoice payment with our fee, then refunds it in two parts", async () => {
    const intent = await payByCard(12000, { invoice_id: INVOICE });
    expect(intent).toMatchObject({ status: "succeeded", application_fee_amount: 240, metadata: { invoice_id: INVOICE } });
    const invoice = db.tables.invoices[0];
    Object.assign(invoice, { status: "paid", stripe_payment_intent_id: intent.id, stripe_paid_amount_pence: 12000 });

    const { refundInvoice } = await import("@/app/staff/invoices/actions");
    expect(await refundInvoice(INVOICE, { amountPence: 5000 })).toEqual({ success: true });
    expect(invoice.status).toBe("part_refunded");
    expect(await refundInvoice(INVOICE, {})).toEqual({ success: true });
    expect(invoice.status).toBe("refunded");

    // What the charge.refunded webhook reads back.
    const charge = await stripe.charges.retrieve(intent.latest_charge as string, {}, onGarage);
    expect(charge).toMatchObject({ payment_intent: intent.id, amount_refunded: 12000, refunded: true });
    const refunds = await stripe.refunds.list({ charge: charge.id, limit: 100 }, onGarage);
    expect(refunds.data.map((r) => r.amount).sort()).toEqual([5000, 7000]);
    expect(refunds.data.map((r) => r.id).sort()).toEqual(db.tables.credit_notes.map((c) => c.stripe_refund_id).sort());
  });

  it("charges a no-show fee to a saved card", async () => {
    const customer = await stripe.customers.create({ email: EMAIL }, onGarage);
    const setup = await stripe.setupIntents.create(
      { customer: customer.id, payment_method: "pm_card_visa", allowed_payment_method_types: ["card"], usage: "off_session", confirm: true },
      onGarage,
    );
    expect(setup.status).toBe("succeeded");
    db.tables.bookings = [
      { id: "b_1", location_id: "l_1", status: "no_show", stripe_customer_id: customer.id, card_payment_method_id: setup.payment_method },
    ];

    const { chargeNoShowFee } = await import("@/app/staff/bookings/actions");
    expect(await chargeNoShowFee("b_1")).toEqual({ success: true, amountPence: 2500 });
    const intent = await stripe.paymentIntents.retrieve(db.tables.bookings[0].no_show_charge_intent_id as string, {}, onGarage);
    expect(intent).toMatchObject({ status: "succeeded", amount_received: 2500, application_fee_amount: 50 });
  });

  it("starts a service plan, then cancels it and refunds the unspent balance", async () => {
    const { ensurePlanStripePrices } = await import("@/lib/service-plans");
    const prices = await ensurePlanStripePrices(db.admin as never, db.tables.service_plans[0] as never, accountId);
    const customer = await stripe.customers.create(
      { email: EMAIL, payment_method: "pm_card_bypassPending", invoice_settings: { default_payment_method: "pm_card_bypassPending" } },
      onGarage,
    );
    const created = await stripe.subscriptions.create(
      {
        customer: customer.id,
        items: [{ price: prices.stripe_price_annual_id! }],
        application_fee_percent: TIERS.starter.feePercent,
        metadata: { kind: "service_plan", service_plan_id: "plan_1", customer_id: "c_1", location_id: "l_1", interval: "year" },
      },
      onGarage,
    );
    expect(created.status).toBe("active");

    // What the webhook stores, from the fields it reads.
    expect(await recordSubscriptionFromStripe(db.admin as never, created)).toEqual({ ok: true });
    const row = db.tables.plan_subscriptions[0];
    expect(row).toMatchObject({ status: "active", interval: "year", customer_id: "c_1" });
    expect(Date.parse(row.current_period_end as string)).toBeGreaterThan(Date.now() + 360 * 24 * HOUR);
    const invoice = await stripe.invoices.retrieve(created.latest_invoice as string, {}, onGarage);
    expect(invoice).toMatchObject({
      status: "paid",
      amount_paid: 15000,
      parent: { subscription_details: { subscription: created.id } },
    });

    const { cancelSubscription, cancelSubscriptionWithRefund } = await import("@/app/dashboard/plans/actions");
    expect(await cancelSubscription(row.id as string)).toEqual({ success: true });

    // Paid £150, used £40 of it: £110 goes back.
    Object.assign(row, { paid_in_pence: 15000 });
    db.tables.plan_service_usage = [{ plan_subscription_id: row.id, walk_in_pence: 4000, status: "consumed" }];
    expect(await cancelSubscriptionWithRefund(row.id as string)).toEqual({ success: true, refundedPence: 11000 });
    expect((await stripe.subscriptions.retrieve(created.id, {}, onGarage)).status).toBe("canceled");
  });
});
