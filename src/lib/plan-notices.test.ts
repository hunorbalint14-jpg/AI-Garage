import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { createTableFake } from "@/test/helpers/table-fake";

const subscriptions = vi.hoisted(() => ({ retrieve: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripe: { subscriptions } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(),
  tenantBookingUrl: (slug: string, path: string) => `https://${slug}.test${path}`,
}));

const { sendEmail } = await import("@/lib/email");
const { reminderDue, runServicePlanSweep, sendPlanChangeNotice } = await import("./plan-notices");

const unix = (iso: string) => Date.parse(iso) / 1000;
const mail = () => vi.mocked(sendEmail).mock.calls.map(([m]) => m);

const row = (over: object = {}) => ({
  id: "ps_1",
  status: "active",
  interval: "year",
  cancel_at_period_end: false,
  created_at: "2027-01-31T10:00:00Z",
  current_period_end: "2028-01-31T10:00:00Z",
  last_reminder_at: null as string | null,
  stripe_subscription_id: "sub_1",
  fee_percent: 1,
  location: { organization: { stripe_account_id: "acct_1", tenant_plan: "pro", tenant_subscription_status: "active" } },
  ...over,
});
const stripeSub = (over: object = {}, interval = "year") =>
  ({
    id: "sub_1",
    status: "active",
    cancel_at_period_end: false,
    ended_at: null,
    billing_cycle_anchor: unix("2027-01-31T10:00:00Z"),
    latest_invoice: { total: 12000 },
    metadata: { customer_id: "c_1", service_plan_id: "sp_1", location_id: "l_1" },
    items: {
      data: [
        {
          current_period_start: unix("2027-01-31T10:00:00Z"),
          current_period_end: unix("2028-01-31T10:00:00Z"),
          price: { unit_amount: 15000, recurring: { interval } },
        },
      ],
    },
    ...over,
  }) as unknown as Stripe.Subscription;

const fake = (subs: object[] = []) =>
  createTableFake({
    plan_subscriptions: subs as Record<string, unknown>[],
    customers: [{ id: "c_1", full_name: "Jane Driver", email: "jane@example.com" }],
    service_plans: [{ id: "sp_1", name: "Gold" }],
    locations: [{ id: "l_1", name: "Camden", address: "1 High St", organization: { id: "o_1", name: "Smith Motors", slug: "smith", phone: "020 7946 0000" } }],
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "m_1" });
});

describe("reminderDue", () => {
  const at = (iso: string) => new Date(`${iso}T09:00:00Z`);
  it("reminds a yearly customer twice, once in each window", () => {
    expect(reminderDue(row(), at("2027-12-31"))).toBe(false);
    expect(reminderDue(row(), at("2028-01-02"))).toBe(true);
    const early = row({ last_reminder_at: "2028-01-02T09:00:00Z" });
    expect(reminderDue(early, at("2028-01-03"))).toBe(false);
    expect(reminderDue(early, at("2028-01-22"))).toBe(true);
    expect(reminderDue(row({ last_reminder_at: "2028-01-22T09:00:00Z" }), at("2028-01-23"))).toBe(false);
  });
  it("reminds a monthly customer before every sixth renewal only", () => {
    const monthly = (end: string) => row({ interval: "month", current_period_end: `${end}T10:00:00Z` });
    expect(reminderDue(monthly("2027-02-28"), at("2027-02-20"))).toBe(false);
    expect(reminderDue(monthly("2027-07-31"), at("2027-07-20"))).toBe(false);
    expect(reminderDue(monthly("2027-07-31"), at("2027-07-22"))).toBe(true);
    expect(reminderDue(monthly("2028-01-31"), at("2028-01-22"))).toBe(true);
  });
});

describe("runServicePlanSweep", () => {
  const now = new Date("2028-01-22T09:00:00Z");

  it("sends one reminder with everything the Act asks for", async () => {
    subscriptions.retrieve.mockResolvedValue(stripeSub());
    const db = fake([row()]);
    expect(await runServicePlanSweep(db.admin as never, now)).toMatchObject({ reminded: 1, errors: [] });
    expect(await runServicePlanSweep(db.admin as never, now)).toMatchObject({ reminded: 0, errors: [] });
    expect(mail()).toHaveLength(1);
    expect(mail()[0]).toMatchObject({ to: "jane@example.com", organizationId: "o_1", locationId: "l_1" });
    for (const part of [
      "Renewal date: 31 January 2028",
      "Payment: £150.00",
      "Your last payment: £120.00 (this one is £30.00 more)",
      "£150.00 every year until you cancel, next on 31 January 2029",
      "https://smith.test/dashboard/plans",
      "by the end of 30 January 2028",
    ])
      expect(mail()[0].text).toContain(part);
  });

  it("gives the next monthly date on the last day of a shorter month", async () => {
    const sub = stripeSub({}, "month");
    subscriptions.retrieve.mockResolvedValue(sub);
    await runServicePlanSweep(fake([row({ interval: "month" })]).admin as never, now);
    expect(mail()[0].text).toContain("every month until you cancel, next on 29 February 2028");
  });

  it("tries again the next day when the email fails", async () => {
    subscriptions.retrieve.mockResolvedValue(stripeSub());
    vi.mocked(sendEmail).mockResolvedValueOnce({ success: false, error: "down" });
    const db = fake([row()]);
    expect((await runServicePlanSweep(db.admin as never, now)).errors).toHaveLength(1);
    expect(db.tables.plan_subscriptions[0].last_reminder_at).toBeNull();
  });

  it.each([
    ["growth", "active", 1, ""],
    ["growth", "canceled", 0, 2],
    ["pro", "active", null, 1],
  ])("moves a plan to the garage's current fee (%s, %s)", async (tenant_plan, tenant_subscription_status, fee_percent, sent) => {
    const db = fake([
      row({
        current_period_end: "2028-12-01T10:00:00Z",
        fee_percent,
        location: { organization: { stripe_account_id: "acct_1", tenant_plan, tenant_subscription_status } },
      }),
    ]);
    expect(await runServicePlanSweep(db.admin as never, now)).toMatchObject({ feesChanged: 1, errors: [] });
    expect(subscriptions.update).toHaveBeenCalledWith("sub_1", { application_fee_percent: sent }, { stripeAccount: "acct_1" });
    expect(db.tables.plan_subscriptions[0].fee_percent).toBe(Number(sent));
    expect(await runServicePlanSweep(db.admin as never, now)).toMatchObject({ feesChanged: 0 });
  });
});

describe("sendPlanChangeNotice", () => {
  const admin = fake().admin as never;
  const END = "2028-01-31T10:00:00+00:00";

  it("confirms a cancellation with the date it ended", async () => {
    await sendPlanChangeNotice(admin, stripeSub({ status: "canceled", ended_at: unix("2027-03-05T12:00:00Z") }), END, undefined);
    expect(mail()[0].text).toContain("ended on 5 March 2027");
  });

  it("announces a future end once", async () => {
    const ending = stripeSub({ cancel_at_period_end: true });
    await sendPlanChangeNotice(admin, ending, END, { cancel_at_period_end: false });
    expect(mail()[0].text).toContain("will end on 31 January 2028");
    await sendPlanChangeNotice(admin, ending, END, {});
    await sendPlanChangeNotice(admin, { ...ending, status: "canceled", ended_at: unix("2028-01-31T10:00:00Z") }, END, undefined);
    expect(mail()).toHaveLength(1);
  });

  it("gives 14 days to change their mind when a yearly plan renews", async () => {
    await sendPlanChangeNotice(admin, stripeSub(), "2027-01-31T10:00:00+00:00", {});
    expect(mail()[0].text).toContain("from 31 January 2027 to the end of 14 February 2027");
  });

  it("says nothing on a monthly renewal, or when nothing changed", async () => {
    await sendPlanChangeNotice(admin, stripeSub({}, "month"), "2027-01-31T10:00:00+00:00", {});
    await sendPlanChangeNotice(admin, stripeSub(), END, {});
    await sendPlanChangeNotice(admin, stripeSub(), null, {});
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
