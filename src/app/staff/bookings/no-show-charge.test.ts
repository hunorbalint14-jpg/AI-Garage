import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";

const create = vi.fn();
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripe: { paymentIntents: { create } }, platformFeePence: vi.fn(() => 0) }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(), tenantBookingUrl: vi.fn() }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { chargeNoShowFee } = await import("./actions");

let db: ReturnType<typeof createTableFake>;
beforeEach(() => {
  create.mockReset().mockResolvedValue({ id: "pi_1" });
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
  db = createTableFake({
    bookings: [{ id: "b_1", location_id: "l_test", status: "no_show", stripe_customer_id: "cus_1", card_payment_method_id: "pm_1", customer: null }],
    organizations: [{ id: "o_test", no_show_fee_pence: 2500, stripe_account_id: "acct_1", stripe_charges_enabled: true }],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

// Issue #787: two clicks took the fee twice.
describe("chargeNoShowFee", () => {
  it("charges once when two people click together", async () => {
    const results = await Promise.all([chargeNoShowFee("b_1"), chargeNoShowFee("b_1")]);
    expect(create).toHaveBeenCalledOnce();
    expect(results.filter((r) => "error" in r)).toHaveLength(1);
    expect(db.tables.bookings[0]).toMatchObject({ no_show_charge_intent_id: "pi_1", no_show_charge_error: null });
  });

  it("can try again after the card was declined", async () => {
    create.mockRejectedValueOnce(Object.assign(new Error("Card declined"), { statusCode: 402 }));
    expect(await chargeNoShowFee("b_1")).toEqual({ error: "Charge failed: Card declined" });
    expect(await chargeNoShowFee("b_1")).not.toHaveProperty("error");
  });

  it("doesn't charge again when Stripe never answered", async () => {
    create.mockRejectedValueOnce(new Error("socket hang up"));
    expect(await chargeNoShowFee("b_1")).toEqual({ error: expect.stringContaining("Check the payment in Stripe") });
    expect(await chargeNoShowFee("b_1")).toHaveProperty("error");
    expect(create).toHaveBeenCalledOnce();
  });
});
