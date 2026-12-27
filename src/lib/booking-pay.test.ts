import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/service-plans", async (original) => ({
  ...(await original<typeof import("@/lib/service-plans")>()),
  getCustomerPlanState: vi.fn(),
}));

import { getCustomerPlanState, type PlanState } from "@/lib/service-plans";
import { inspectionToPay } from "./booking-pay";

const org = { slug: "garage", stripe_account_id: "acct_1", stripe_charges_enabled: true };
const visit = {
  id: "b_1", status: "scheduled", paid_at: null, covered_by_plan: false, visit_postcode: "SM1 4AB", visit_fee: 36,
  service: { id: "s_1", price: 120, pre_purchase: true }, location: { organization: org },
};
const pence = async (booking: object = {}) =>
  (await inspectionToPay(createTableFake({ bookings: [{ ...visit, ...booking }] }).admin as never, "b_1"))?.pence;
const plan = (values: Partial<PlanState>) =>
  vi.mocked(getCustomerPlanState).mockResolvedValue({
    benefitsStartAt: null, currentPeriodEnd: "2028-01-01", paidInPence: 0, valueDrawnPence: 0, discount: null, remaining: new Map(), ...values,
  } as PlanState);

beforeEach(() => vi.mocked(getCustomerPlanState).mockResolvedValue(null));

describe("inspectionToPay", () => {
  it("is the inspection plus any call-out fee", async () => {
    expect(await pence()).toBe(15600);
    expect(await pence({ visit_postcode: null, visit_fee: null })).toBe(12000);
  });

  it("follows the buyer's plan", async () => {
    expect(await pence({ covered_by_plan: true })).toBe(3600);
    plan({ discount: { type: "percent", value: 10 } });
    expect(await pence()).toBe(14400);
    plan({ paidInPence: 20000, remaining: new Map([["s_1", 1]]) });
    expect(await pence()).toBeUndefined();
  });

  it.each([
    ["the call-out fee isn't set", { visit_fee: null }],
    ["it's paid", { paid_at: "2027-01-01" }],
    ["work has started", { status: "in_progress" }],
    ["it's cancelled", { status: "cancelled" }],
    ["it's another service", { service: { ...visit.service, pre_purchase: false } }],
    ["it's free", { service: { ...visit.service, price: 0 }, visit_fee: 0 }],
    ["the garage can't take cards", { location: { organization: { ...org, stripe_charges_enabled: false } } }],
  ])("is nothing when %s", async (_why, booking) => {
    expect(await pence(booking)).toBeUndefined();
  });
});
