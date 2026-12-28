import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";

const create = vi.fn();
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripe: { refunds: { create } }, tenantPayUrl: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/credit-notes", () => ({ recordRefundCreditNote: vi.fn(), recomputeInvoiceRefundStatus: vi.fn() }));
vi.mock("@/lib/accounting/sync", () => ({ pushCreditNoteToAccounting: vi.fn(async () => {}) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { recordRefundCreditNote } = await import("@/lib/credit-notes");
const { refundInvoice } = await import("./actions");

const keys = () => create.mock.calls.map(([, options]) => options.idempotencyKey);

beforeEach(() => {
  vi.clearAllMocks();
  create.mockReset().mockResolvedValue({ id: "re_1" });
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
  vi.mocked(recordRefundCreditNote).mockResolvedValue({ creditNoteId: "cn_1", duplicate: false });
  const db = createTableFake({
    invoices: [{ id: "i_1", location_id: "l_test", total: 60, vat_rate: 20, status: "paid", stripe_payment_intent_id: "pi_1", stripe_paid_amount_pence: 6000 }],
    organizations: [{ id: "o_test", stripe_account_id: "acct_1" }],
    credit_notes: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

// Issue #787: two clicks sent two refunds.
describe("refundInvoice", () => {
  it("gives two clicks the same key, so Stripe refunds once", async () => {
    await Promise.all([refundInvoice("i_1", { amountPence: 2000 }), refundInvoice("i_1", { amountPence: 2000 })]);
    expect(keys()).toEqual(["refund-i_1-0-2000", "refund-i_1-0-2000"]);
  });

  it("can try again after Stripe refused, instead of getting the old refusal back", async () => {
    create.mockRejectedValueOnce(Object.assign(new Error("Insufficient funds"), { headers: { "idempotent-replayed": "true" } }));
    expect(await refundInvoice("i_1", {})).toEqual({ success: true });
    expect(new Set(keys()).size).toBe(2);
  });

  it("shows a fresh refusal and doesn't ask twice", async () => {
    create.mockRejectedValue(Object.assign(new Error("Insufficient funds"), { headers: {} }));
    expect(await refundInvoice("i_1", {})).toEqual({ error: "Stripe refund failed: Insufficient funds" });
    expect(create).toHaveBeenCalledOnce();
  });

  it("doesn't call it done when the credit note wasn't saved", async () => {
    vi.mocked(recordRefundCreditNote).mockResolvedValue({ creditNoteId: null, duplicate: false });
    expect(await refundInvoice("i_1", {})).toEqual({ error: expect.stringContaining("credit note isn't saved") });
  });
});
