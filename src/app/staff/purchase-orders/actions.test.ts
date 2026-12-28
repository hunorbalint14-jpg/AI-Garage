import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { createPurchaseOrder, receivePurchaseOrder } = await import("./actions");

type Tables = Parameters<typeof createTableFake>[0];
function setup(tables: Tables, opts?: Parameters<typeof createTableFake>[1]) {
  const db = createTableFake(tables, opts);
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ products: true }));
  return db;
}

beforeEach(() => vi.clearAllMocks());

describe("ordering parts for a job", () => {
  it("links a line to a job here, never to another garage's job", async () => {
    const db = setup({
      products: [],
      job_items: [
        { id: "ours", "job.location_id": "l_test" },
        { id: "theirs", "job.location_id": "l_other" },
      ],
    });
    const line = { productId: null, description: "Pads", quantity: 1, unitCost: 20 };
    expect(
      await createPurchaseOrder({
        supplierId: null,
        reference: null,
        notes: null,
        items: [{ ...line, jobItemId: "ours" }, { ...line, jobItemId: "theirs" }, line],
      }),
    ).toEqual({ success: true });
    expect(db.tables.purchase_order_items.map((r) => r.job_item_id)).toEqual(["ours", null, null]);
  });
});

describe("receivePurchaseOrder", () => {
  const tables = (): Tables => ({
    purchase_orders: [{ id: "po", location_id: "l_test", status: "ordered" }],
    purchase_order_items: [
      { purchase_order_id: "po", product_id: "pads", quantity: 2, unit_cost: 18.5, job_item_id: "line_pads" },
      { purchase_order_id: "po", product_id: null, quantity: 1, unit_cost: 0, job_item_id: "line_unpriced" },
    ],
    products: [{ id: "pads", location_id: "l_test", stock_qty: 1 }],
    job_items: [
      { id: "line_pads", unit_cost: 22 },
      { id: "line_unpriced", unit_cost: 7 },
    ],
  });

  it("puts the price paid on the job and the parts in stock", async () => {
    const db = setup(tables());
    expect(await receivePurchaseOrder("po")).toEqual({ success: true });
    expect(db.tables.job_items.map((r) => r.unit_cost)).toEqual([18.5, 7]);
    expect(db.tables.products[0].stock_qty).toBe(3);
    expect(db.tables.purchase_orders[0].status).toBe("received");
  });

  it("adds no stock when the job's cost couldn't be saved, so it can be tried again", async () => {
    const db = setup(tables(), { failOn: "job_items" });
    expect(await receivePurchaseOrder("po")).toEqual({ error: "job_items failed" });
    expect(db.tables.products[0].stock_qty).toBe(1);
    expect(db.tables.purchase_orders[0].status).toBe("ordered");
  });

  it("adds the parts once when two people press Receive together", async () => {
    const db = setup(tables());
    const results = await Promise.all([receivePurchaseOrder("po"), receivePurchaseOrder("po")]);
    expect(results.filter((r) => "success" in r)).toHaveLength(1);
    expect(db.tables.products[0].stock_qty).toBe(3);
  });

  it("says so when the stock couldn't be updated", async () => {
    const db = setup({ ...tables(), products: [] });
    expect(await receivePurchaseOrder("po")).toEqual({ error: expect.stringContaining("stock of 1 part") });
    expect(db.tables.purchase_orders[0].status).toBe("received");
  });
});
