import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/accounting/sync", () => ({ pushAllocationToAccounting: vi.fn(async () => {}) }));

const { pushAllocationToAccounting } = await import("@/lib/accounting/sync");
const { applyAccountPayment } = await import("./account-payments");

// How the money is spread is decided in the database function
// apply_account_payment, which supabase/tests exercises.
const args = { organizationId: "o_1", customerId: "c_1", locationId: "l_1", amount: 60, method: "card", reference: "Stripe cs_1" };
const rpc = vi.fn();
const admin = { rpc } as never;

beforeEach(() => vi.clearAllMocks());

describe("applyAccountPayment", () => {
  it("records the payment and sends each allocation to accounting", async () => {
    rpc.mockResolvedValue({ data: [{ payment_id: "p_1", unallocated: "30.00", allocation_ids: ["a_1", "a_2"] }], error: null });
    expect(await applyAccountPayment(admin, args)).toEqual({
      paymentId: "p_1",
      allocatedTo: 2,
      unallocated: 30,
      allocationIds: ["a_1", "a_2"],
    });
    expect(pushAllocationToAccounting).toHaveBeenCalledTimes(2);
  });

  it("leaves accounting to the caller when the payment is for one invoice", async () => {
    rpc.mockResolvedValue({ data: [{ payment_id: "p_1", unallocated: 0, allocation_ids: ["a_1"] }], error: null });
    await applyAccountPayment(admin, { ...args, invoiceId: "i_1" });
    expect(rpc).toHaveBeenCalledWith("apply_account_payment", expect.objectContaining({ p_invoice_id: "i_1" }));
    expect(pushAllocationToAccounting).not.toHaveBeenCalled();
  });

  it("reports a failed save, and refuses an amount that isn't more than 0", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    expect(await applyAccountPayment(admin, args)).toEqual({ error: "down" });
    expect(await applyAccountPayment(admin, { ...args, amount: 0 })).toHaveProperty("error");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
