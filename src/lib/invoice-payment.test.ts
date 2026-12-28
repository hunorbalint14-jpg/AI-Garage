import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-notifications", () => ({ createStaffNotification: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));

const { createStaffNotification } = await import("@/lib/staff-notifications");
const { recordInvoicePayment } = await import("./invoice-payment");

const setup = (invoice: object = {}) =>
  createTableFake({ invoices: [{ id: "i_1", invoice_number: "INV-1", location_id: "l_1", status: "sent", stripe_payment_intent_id: null, ...invoice }] });
const pay = (db: ReturnType<typeof setup>, paymentIntentId: string, sessionId?: string) =>
  recordInvoicePayment(db.admin as never, "i_1", { paymentIntentId, pence: 12000, sessionId });

beforeEach(() => vi.clearAllMocks());

// Issue #785: a second payment replaced the first and nobody was told.
describe("recordInvoicePayment", () => {
  it("settles once when Stripe reports one payment through both events", async () => {
    const db = setup();
    expect(await pay(db, "pi_1")).toBe(true);
    expect(await pay(db, "pi_1", "cs_1")).toBe(false);
    expect(db.tables.invoices[0]).toMatchObject({ status: "paid", stripe_payment_intent_id: "pi_1", stripe_paid_amount_pence: 12000 });
    expect(createStaffNotification).not.toHaveBeenCalled();
  });

  it("keeps the first payment and asks for one refund when a second arrives", async () => {
    const db = setup();
    await pay(db, "pi_1", "cs_1");
    expect(await pay(db, "pi_2")).toBe(false);
    expect(await pay(db, "pi_2", "cs_2")).toBe(false);
    expect(db.tables.invoices[0].stripe_payment_intent_id).toBe("pi_1");
    expect(createStaffNotification).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: "invoice.refund_due", locationId: "l_1", body: expect.stringContaining("£120.00") }),
    );
  });

  it.each(["paid", "refunded", "part_refunded"])("leaves an invoice that is %s as it is", async (status) => {
    const db = setup({ status });
    expect(await pay(db, "pi_2", "cs_2")).toBe(false);
    expect(db.tables.invoices[0].status).toBe(status);
    expect(createStaffNotification).toHaveBeenCalledOnce();
  });
});
