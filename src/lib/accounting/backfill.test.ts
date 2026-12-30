import { expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("./sync", () => ({
  pushInvoiceToAccounting: vi.fn(async () => null),
  pushPaymentToAccounting: vi.fn(async () => null),
  pushAllocationToAccounting: vi.fn(async () => null),
  pushCreditNoteToAccounting: vi.fn(async () => null),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { pushInvoiceToAccounting, pushPaymentToAccounting } = await import("./sync");
const { runAccountingBackfill } = await import("./backfill");

it("gets to newer invoices when the oldest ones keep failing", async () => {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const invoice = (id: string, more = {}) => ({
    id, organization_id: "o_1", is_demo: false, issued_at: ago(5), status: "paid", total: 10, paid_at: ago(4), payment_allocations: [], ...more,
  });
  const failed = (entity_id: string, days: number) => ({ entity_id, organization_id: "o_1", status: "failed", created_at: ago(days) });
  const db = createTableFake({
    invoices: [
      invoice("stuck_today"),
      invoice("stuck_last_week"),
      // Paid through an account payment: never sent here, so it must not use up a place.
      invoice("allocated", { accounting_invoice_id: "x", payment_allocations: [{ id: "a_1" }] }),
      invoice("new"),
    ],
    accounting_sync_log: [failed("stuck_last_week", 9), failed("stuck_today", 8), failed("stuck_last_week", 7), failed("stuck_today", 1)],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);

  await runAccountingBackfill("o_1", ago(30), 2);

  expect(vi.mocked(pushInvoiceToAccounting).mock.calls.flat()).toEqual(["new", "stuck_last_week"]);
  expect(vi.mocked(pushPaymentToAccounting).mock.calls.map(([a]) => a.invoiceId)).toEqual(["new", "stuck_last_week"]);
});
