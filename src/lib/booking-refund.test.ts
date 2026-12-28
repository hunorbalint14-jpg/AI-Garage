import { describe, it, expect, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

const { createStaffNotification } = vi.hoisted(() => ({ createStaffNotification: vi.fn() }));
vi.mock("@/lib/staff-notifications", () => ({ createStaffNotification }));

import { onlinePaymentToRefund, recordBookingPayment } from "./booking-refund";

const payment = {
  paid_at: "2027-01-04T09:00:00Z",
  paid_amount_pence: 12000,
  stripe_payment_intent_id: "pi_1",
  stripe_checkout_session_id: "cs_1",
};

describe("paid bookings and cancellation (#746)", () => {
  it.each([
    ["payment_pending", "scheduled", 0],
    ["scheduled", "scheduled", 0],
    ["in_progress", "in_progress", 1],
    ["no_show", "no_show", 1],
    ["cancelled", "cancelled", 1],
  ])("a payment for a %s booking leaves it %s", async (before, after, notified) => {
    createStaffNotification.mockClear();
    const db = createTableFake({ bookings: [{ id: "b_1", location_id: "l_1", status: before }] });
    expect(await recordBookingPayment(db.admin as never, "b_1", payment)).toBe(before === "payment_pending" ? "confirmed" : "paid");
    expect(db.tables.bookings[0]).toMatchObject({ status: after, paid_amount_pence: 12000 });
    expect(createStaffNotification).toHaveBeenCalledTimes(notified);
  });

  it("owes a refund only for money not already given back", async () => {
    const owed = (booking: object, invoices: object[]) =>
      onlinePaymentToRefund(
        createTableFake({ bookings: [{ id: "b_1", ...booking }], invoices: invoices as never }).admin as never,
        "b_1",
      );
    const invoice = { id: "i_1", booking_id: "b_1", status: "paid" };
    expect(await owed(payment, [invoice])).toEqual({ amount: "£120.00", invoiceId: "i_1" });
    expect(await owed(payment, [{ ...invoice, status: "refunded" }])).toBeNull();
    expect(await owed({ paid_at: null }, [])).toBeNull();
  });
});
