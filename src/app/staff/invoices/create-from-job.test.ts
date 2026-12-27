import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// Audit finding 1: money the customer already paid, or that their plan covers,
// must come off the job invoice exactly once.

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ tenantPayUrl: vi.fn(), stripe: {} }));
vi.mock("@/lib/document-numbers", () => ({ nextDocumentNumber: vi.fn(async () => ({ number: "INV-1" })) }));
vi.mock("@/lib/accounting/sync", () => ({
  pushInvoiceToAccounting: vi.fn(async () => null),
  pushAllocationToAccounting: vi.fn(async () => null),
  pushPaymentToAccounting: vi.fn(async () => null),
  voidInvoiceInAccounting: vi.fn(async () => true),
}));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { pushAllocationToAccounting } = await import("@/lib/accounting/sync");
const { sendEmail } = await import("@/lib/email");
const { createInvoiceFromJob, deleteInvoice, markInvoicePaid, sendInvoice } = await import("./actions");

type Tables = Parameters<typeof createTableFake>[0];

function setup(over: Tables = {}, opts: { failOn?: string } = {}) {
  const db = createTableFake(
    {
      organizations: [{ id: "o_test", vat_registered: true }],
      customers: [{ id: "c_1" }],
      jobs: [{ id: "j_1", location_id: "l_test", customer_id: "c_1", status: "complete", booking_id: "b_1" }],
      job_items: [{ id: "ji_1", job_id: "j_1", type: "labour", quantity: 1, unit_price: 500, service_id: null, vat_rate: 20 }],
      bookings: [{ id: "b_1", from_quote_id: null }],
      quotes: [],
      invoices: [],
      payments: [],
      payment_allocations: [],
      plan_subscriptions: [],
      plan_service_usage: [],
      ...over,
    },
    opts,
  );
  // apply_account_payment for one invoice. The real function is tested in supabase/tests.
  db.admin.rpc = vi.fn(async (_fn: string, a: Record<string, never>) => {
    if (opts.failOn === "payments") return { data: null, error: { message: "payments failed" } };
    db.tables.payments.push({ id: "p_new", amount: a.p_amount, method: a.p_method, reference: a.p_reference, received_at: a.p_received_at });
    Object.assign(db.tables.invoices.find((i) => i.id === a.p_invoice_id)!, { amount_paid: a.p_amount });
    return { data: [{ payment_id: "p_new", unallocated: 0, allocation_ids: ["a_new"] }], error: null };
  }) as never;
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  return db;
}

// The fake has no column defaults or triggers; the credit filters on this.
const create = async (db: ReturnType<typeof setup>) => {
  const from = db.admin.from;
  db.admin.from = ((table: string) => {
    for (const i of db.tables.invoices) {
      i.organization_id ??= "o_test";
      i.status ??= "draft";
    }
    return from(table);
  }) as typeof from;
  return createInvoiceFromJob("j_1");
};

const deposit = (over: object) => ({
  id: "q_1",
  organization_id: "o_test",
  job_id: null,
  deposit_amount: 120,
  deposit_paid_at: "2026-12-01T09:00:00Z",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
});

describe("quote deposits", () => {
  it.each([
    ["on the job's own quote", { quotes: [deposit({ job_id: "j_1" })] }],
    ["on the quote the booking came from", { quotes: [deposit({})], bookings: [{ id: "b_1", from_quote_id: "q_1" }] }],
  ])("come off the invoice: %s", async (_name, tables) => {
    const db = setup(tables);
    expect(await create(db)).toMatchObject({ success: true });
    expect(db.tables.invoices[0]).toMatchObject({ total: 600, amount_paid: 120, status: "draft" });
    expect(db.tables.payments).toEqual([
      expect.objectContaining({ amount: 120, method: "card", reference: "Quote deposit q_1", received_at: "2026-12-01" }),
    ]);
    await vi.waitFor(() => expect(pushAllocationToAccounting).toHaveBeenCalledTimes(1));
  });

  it("ignores unpaid deposits, other garages' quotes and deposits already used", async () => {
    const db = setup({
      quotes: [
        deposit({ id: "q_unpaid", job_id: "j_1", deposit_paid_at: null }),
        deposit({ id: "q_foreign", job_id: "j_1", organization_id: "o_other" }),
        deposit({ id: "q_used", job_id: "j_1" }),
      ],
      payments: [{ id: "p_1", organization_id: "o_test", reference: "Quote deposit q_used" }],
    });
    expect(await create(db)).toMatchObject({ success: true });
    expect(db.tables.invoices[0].amount_paid ?? 0).toBe(0);
    expect(db.tables.payments).toHaveLength(1);
  });

  it("removes the invoice again if the deposit can't be recorded", async () => {
    const db = setup({ quotes: [deposit({ job_id: "j_1" })] }, { failOn: "payments" });
    expect(await create(db)).toHaveProperty("error");
    expect(db.tables.invoices).toEqual([]);
    expect(db.tables.jobs[0].status).toBe("complete");
  });

  it("is freed when the invoice is deleted, but other payments block the delete", async () => {
    const invoice = { id: "i_1", location_id: "l_test", job_id: "j_1", status: "draft", invoice_number: "INV-1" };
    const alloc = (reference: string) => ({
      invoices: [{ ...invoice }],
      payments: [{ id: "p_1", reference }],
      payment_allocations: [{ id: "a_1", invoice_id: "i_1", payment_id: "p_1", payment: { reference } }],
    });
    const db = setup(alloc("Quote deposit q_1"));
    await deleteInvoice("i_1");
    expect(db.tables.payments).toEqual([]);
    expect(db.tables.invoices).toEqual([]);

    const blocked = setup(alloc("BACS 42"));
    expect(await deleteInvoice("i_1")).toHaveProperty("error");
    expect(blocked.tables.payments).toHaveLength(1);
    expect(blocked.tables.invoices).toHaveLength(1);
  });
});

describe("plan service reserved at booking", () => {
  const activePlan = {
    id: "ps_1", customer_id: "c_1", organization_id: "o_test", location_id: "l_test", status: "active",
    current_period_end: "2099-01-01", paid_in_pence: 0, benefits_start_at: null, created_at: "2026-01-01",
    service_plan: { id: "sp_1", name: "Care", discount_type: "percent", discount_value: 10 },
  };

  it.each([
    ["covers its own line and nothing else", [], 60],
    // 10% off the £50 of other work only, not off the covered service too.
    ["leaves the plan discount for the other work", [activePlan], 54],
  ])("%s", async (_name, plan_subscriptions, total) => {
    // £120 inc VAT service = £100 net line, plus £50 net of other work.
    const db = setup({
      plan_subscriptions,
      service_plan_items: [],
      job_items: [
        { id: "ji_1", job_id: "j_1", type: "labour", quantity: 1, unit_price: 100, service_id: "s_1", vat_rate: 20 },
        { id: "ji_2", job_id: "j_1", type: "part", quantity: 1, unit_price: 50, service_id: null, vat_rate: 20 },
      ],
      plan_service_usage: [
        { id: "u_1", booking_id: "b_1", service_id: "s_1", status: "reserved", walk_in_pence: 12000, plan_subscription_id: "ps_1", period_end: "2027-01-01" },
      ],
    });
    expect(await create(db)).toMatchObject({ success: true });
    expect(db.tables.invoices[0]).toMatchObject({ membership_credit_amount: 100, total });
  });
});

describe("invoices that are already settled", () => {
  it.each(["paid", "part_refunded", "refunded"])("a %s invoice can't be sent, marked paid or deleted", async (status) => {
    const db = setup({
      invoices: [{ id: "i_1", location_id: "l_test", job_id: "j_1", status, total: 100, amount_paid: 0, customer: { email: "a@b.test" } }],
    });
    for (const action of [sendInvoice, markInvoicePaid, deleteInvoice]) {
      expect(await action("i_1")).toHaveProperty("error");
    }
    expect(db.tables.invoices).toMatchObject([{ status }]);
    expect(db.tables.jobs[0].status).toBe("complete");
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
