import { describe, it, expect, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/accounting/sync", () => ({ pushAllocationToAccounting: vi.fn(async () => {}) }));

const { applyAccountPayment } = await import("./account-payments");

// AI Scan alert #62 (defence in depth): an account payment only ever settles
// the paying organisation's invoices, whatever customer id it was given.
describe("applyAccountPayment", () => {
  it("allocates only to the organisation's own open invoices", async () => {
    const db = createTableFake({
      invoices: [
        { id: "inv_own", organization_id: "o_1", customer_id: "c_1", status: "sent", total: 30, amount_paid: 0 },
        { id: "inv_foreign", organization_id: "o_2", customer_id: "c_1", status: "sent", total: 30, amount_paid: 0 },
      ],
      payments: [],
      payment_allocations: [],
    });
    const res = await applyAccountPayment(db.admin as never, {
      organizationId: "o_1",
      customerId: "c_1",
      locationId: "l_1",
      amount: 60,
      method: "card",
      reference: "Stripe cs_1",
    });
    expect(res).toMatchObject({ allocatedTo: 1, unallocated: 30 });
    expect(db.tables.payment_allocations).toEqual([expect.objectContaining({ invoice_id: "inv_own", amount: 30 })]);
    expect(db.tables.invoices.find((i) => i.id === "inv_foreign")).toMatchObject({ status: "sent", amount_paid: 0 });
  });
});
