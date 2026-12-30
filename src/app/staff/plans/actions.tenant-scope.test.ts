import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #16: editing a plan scoped the service_plans update to the
// caller's org, but a zero-row update isn't an error, so a foreign planId fell
// through to the included services and wiped that other tenant's included services.

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/service-plans", () => ({ ensurePlanStripePrices: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { upsertServicePlan } = await import("./actions");

let db: ReturnType<typeof createTableFake>;

function form(serviceId: string | null = "s_mine") {
  const fd = new FormData();
  fd.set("name", "Gold");
  if (serviceId) fd.set("includedServices", JSON.stringify([{ service_id: serviceId, quantity_per_period: 1 }]));
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
  db = createTableFake({
    service_plans: [
      { id: "p_mine", organization_id: "o_test", location_id: "l_test", name: "Silver" },
      { id: "p_branch2", organization_id: "o_test", location_id: "l_2", name: "Branch 2 plan" },
      { id: "p_theirs", organization_id: "o_other", name: "Their plan" },
    ],
    service_plan_items: [
      { id: "i_1", service_plan_id: "p_theirs", service_id: "s_theirs", quantity_per_period: 2 },
      { id: "i_2", service_plan_id: "p_branch2", service_id: "s_branch2", quantity_per_period: 1 },
    ],
    services: [{ id: "s_mine", location_id: "l_test" }, { id: "s_branch2", location_id: "l_2" }],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

describe("upsertServicePlan with an existing plan id", () => {
  it("refuses another org's plan and leaves its included services alone", async () => {
    expect(await upsertServicePlan(form(), "p_theirs")).toEqual({ error: "Plan not found." });
    expect(db.writes).toEqual([]);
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

  const branch2Items = () => db.tables.service_plan_items.filter((i) => i.service_plan_id === "p_branch2").map((i) => i.service_id);

  it("keeps another branch's plan's services when saved from this branch", async () => {
    expect(await upsertServicePlan(form("s_branch2"), "p_branch2")).toEqual({ success: true });
    expect(branch2Items()).toEqual(["s_branch2"]);
  });

  it("leaves the services alone when the form had none to choose from", async () => {
    expect(await upsertServicePlan(form(null), "p_branch2")).toEqual({ success: true });
    expect(branch2Items()).toEqual(["s_branch2"]);
  });

  it("refuses a service from a branch that isn't the plan's, and changes nothing", async () => {
    expect(await upsertServicePlan(form("s_mine"), "p_branch2")).toHaveProperty("error");
    expect(db.writes).toEqual([]);
  });
});
