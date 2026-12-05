import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #16: editing a plan scoped the service_plans update to the
// caller's org, but a zero-row update isn't an error, so a foreign planId fell
// through to syncPlanItems and wiped that other tenant's included services.

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/service-plans", () => ({ ensurePlanStripePrices: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { upsertServicePlan } = await import("./actions");

let db: ReturnType<typeof createTableFake>;

function form() {
  const fd = new FormData();
  fd.set("name", "Gold");
  fd.set("includedServices", JSON.stringify([{ service_id: "s_mine", quantity_per_period: 1 }]));
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
  db = createTableFake({
    service_plans: [
      { id: "p_mine", organization_id: "o_test", name: "Silver" },
      { id: "p_theirs", organization_id: "o_other", name: "Their plan" },
    ],
    service_plan_items: [
      { id: "i_1", service_plan_id: "p_theirs", service_id: "s_theirs", quantity_per_period: 2 },
    ],
    services: [{ id: "s_mine", location_id: "l_test" }],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

describe("upsertServicePlan with an existing plan id", () => {
  it("refuses another org's plan and leaves its included services alone", async () => {
    expect(await upsertServicePlan(form(), "p_theirs")).toEqual({ error: "Plan not found." });
    expect(db.tables.service_plan_items).toEqual([
      expect.objectContaining({ service_plan_id: "p_theirs", service_id: "s_theirs" }),
    ]);
    expect(db.tables.service_plans.find((p) => p.id === "p_theirs")).toMatchObject({ name: "Their plan" });
  });

  it("still edits the caller's own plan", async () => {
    const res = await upsertServicePlan(form(), "p_mine");
    expect(res).not.toHaveProperty("error");
    expect(db.tables.service_plans.find((p) => p.id === "p_mine")).toMatchObject({ name: "Gold" });
    expect(db.tables.service_plan_items).toContainEqual(
      expect.objectContaining({ service_plan_id: "p_mine", service_id: "s_mine" }),
    );
  });
});
