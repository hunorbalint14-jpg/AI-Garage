import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: vi.fn(async () => true) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/staff-notifications", () => ({ createStaffNotification: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { requireStaffContext } = await import("@/lib/staff-context");
const { createStaffNotification } = await import("@/lib/staff-notifications");
const { hashCheckToken } = await import("@/lib/inspection-links");
const { markCarBought } = await import("./actions");
const { confirmNewOwner, generateInspectionQuote } = await import("@/app/staff/jobs/[id]/inspection/actions");

const ctx = mockStaffContext({ orgRole: "owner" });
const TOKEN = "a-long-enough-token";
const buyer = { id: "c_buyer", full_name: "Bea Buyer" };
const seller = { id: "c_seller", full_name: "Sam Seller" };
let db: ReturnType<typeof createTableFake>;

// The fake ignores select strings, so what the queries embed sits on the row.
function setup(owner: typeof seller | null, prePurchase = true) {
  const vehicle = { id: "v_1", organization_id: ctx.organization.id, registration: "AB19CDE", customer_id: owner?.id ?? null, owner };
  db = createTableFake({
    vehicles: [vehicle],
    inspections: [
      {
        id: "i_1",
        slug: "hc-1",
        token_hash: hashCheckToken(TOKEN),
        status: "sent",
        pre_purchase: prePurchase,
        location_id: ctx.location.id,
        job_id: "j_1",
        location: { id: ctx.location.id, organization_id: ctx.organization.id },
        job: { id: "j_1", customer: buyer, vehicle },
      },
    ],
    deferred_work: [
      { id: "d_old", vehicle_id: "v_1", customer_id: "c_seller", status: "open" },
      { id: "d_other", vehicle_id: "v_2", customer_id: "c_seller", status: "open" },
    ],
    tyre_recommendations: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(ctx);
});

describe("I bought this car", () => {
  it("gives a car nobody owns to the buyer, and tells the garage once", async () => {
    setup(null);
    expect(await markCarBought("hc-1", TOKEN, true)).toEqual({ success: true });
    expect(await markCarBought("hc-1", TOKEN, false)).toEqual({ success: true });
    expect(db.tables.vehicles[0].customer_id).toBe("c_buyer");
    expect(db.tables.inspections[0]).toMatchObject({ bought_at: expect.any(String), repair_quote_wanted: true });
    expect(createStaffNotification).toHaveBeenCalledTimes(1);
  });

  it("needs the report's own link, and a pre-purchase report", async () => {
    setup(null);
    expect(await markCarBought("hc-1", "some-other-long-token", false)).toHaveProperty("error");
    setup(null, false);
    expect(await markCarBought("hc-1", TOKEN, false)).toHaveProperty("error");
    expect(db.tables.vehicles[0].customer_id).toBeNull();
  });

  it("leaves someone else's car alone until staff confirm, then stops chasing the old owner", async () => {
    setup(seller);
    expect(await confirmNewOwner("i_1")).toEqual({ error: "The buyer hasn't said they bought this car." });
    // The buyer isn't told it was on file for someone else.
    expect(await markCarBought("hc-1", TOKEN, false)).toEqual({ success: true });
    expect(db.tables.vehicles[0].customer_id).toBe("c_seller");
    expect(vi.mocked(createStaffNotification).mock.calls[0][0].body).toContain("confirm the new owner");
    expect(await generateInspectionQuote("i_1", [{ itemId: "x", description: "Pads", price: 1 }])).toHaveProperty("error");

    vi.mocked(requireStaffContext).mockResolvedValue({ ...ctx, location: { ...ctx.location, id: "l_other" } });
    expect(await confirmNewOwner("i_1")).toEqual({ error: "Inspection not found." });
    vi.mocked(requireStaffContext).mockResolvedValue(ctx);

    expect(await confirmNewOwner("i_1")).toEqual({ success: true });
    expect(db.tables.vehicles[0].customer_id).toBe("c_buyer");
    expect(db.tables.deferred_work.map((d) => d.status)).toEqual(["dismissed", "open"]);
  });
});

describe("quoting a health check", () => {
  function setupCheck() {
    setup(buyer, false);
    Object.assign(db.tables.inspections[0], { status: "complete", quote_id: null });
    db.tables.jobs = [{ id: "j_1", location_id: ctx.location.id, status: "open" }];
    db.tables.inspection_items = [
      { id: "f_1", inspection_id: "i_1", label: "Front pads & discs", rag: "red", outcome: "none", sort_order: 1, customer_summary: "Your front brake discs are worn below the safe limit." },
    ];
  }

  it("puts the work on the line, not the explanation the customer reads", async () => {
    setupCheck();
    const res = await generateInspectionQuote("i_1", [{ itemId: "f_1", description: " Replace front brake discs and pads ", price: 240 }]);
    expect(res).toMatchObject({ success: true });
    expect(db.tables.quote_items).toEqual([
      expect.objectContaining({ description: "Replace front brake discs and pads", unit_price: 240, inspection_item_id: "f_1" }),
    ]);
  });

  it("needs to be told what the work is", async () => {
    setupCheck();
    expect(await generateInspectionQuote("i_1", [{ itemId: "f_1", description: "  ", price: 240 }])).toHaveProperty("error");
    expect(db.tables.quote_items).toBeUndefined();
  });
});
