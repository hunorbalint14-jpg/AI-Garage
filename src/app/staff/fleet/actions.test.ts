import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { createFleetCompany, updateFleetCompany, deleteFleetCompany, assignCustomerToFleet } =
  await import("./actions");

beforeEach(() => vi.clearAllMocks());

describe.each([
  ["createFleetCompany", () => createFleetCompany(new FormData())],
  ["updateFleetCompany", () => updateFleetCompany("f_1", new FormData())],
  ["deleteFleetCompany", () => deleteFleetCompany("f_1")],
  ["assignCustomerToFleet", () => assignCustomerToFleet("c_1", null)],
])("%s denies without fleet perm", (_name, run) => {
  it("returns Permission denied", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ fleet: false }));
    expect(await run()).toEqual({ error: "Permission denied." });
  });
});

// AI Scan alert #58: the fleet id came from the client unchecked, so a garage
// could file its customers (and their vehicles) under another garage's fleet,
// whose detail page lists customers by fleet_company_id alone.
describe("assignCustomerToFleet scope", () => {
  const fake = () => {
    const db = createTableFake({
      fleet_companies: [
        { id: "f_own", location_id: "l_test" },
        { id: "f_foreign", location_id: "l_other" },
      ],
      customers: [
        { id: "c_own", organization_id: "o_test", fleet_company_id: null },
        { id: "c_foreign", organization_id: "o_other", fleet_company_id: null },
      ],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ fleet: true }));
    return db;
  };

  it("refuses another branch's fleet", async () => {
    const db = fake();
    expect(await assignCustomerToFleet("c_own", "f_foreign")).toEqual({ error: "Fleet company not found." });
    expect(db.writes).toEqual([]);
  });

  it("refuses another garage's customer", async () => {
    const db = fake();
    expect(await assignCustomerToFleet("c_foreign", "f_own")).toHaveProperty("error");
    expect(db.tables.customers.find((c) => c.id === "c_foreign")?.fleet_company_id).toBeNull();
  });

  it("leaves a customer in the fleet they are already in", async () => {
    const db = fake();
    db.tables.customers[0].fleet_company_id = "f_other";
    expect(await assignCustomerToFleet("c_own", "f_own")).toHaveProperty("error");
    expect(db.tables.customers[0].fleet_company_id).toBe("f_other");
  });

  it("files this garage's customer under this branch's fleet, and takes them off again", async () => {
    const db = fake();
    expect(await assignCustomerToFleet("c_own", "f_own")).toEqual({ success: true });
    expect(db.tables.customers.find((c) => c.id === "c_own")?.fleet_company_id).toBe("f_own");
    expect(await assignCustomerToFleet("c_own", null)).toEqual({ success: true });
    expect(db.tables.customers.find((c) => c.id === "c_own")?.fleet_company_id).toBeNull();
  });
});

describe("deleteFleetCompany scope", () => {
  it("unlinks no one from another branch's fleet", async () => {
    const db = createTableFake({
      fleet_companies: [{ id: "f_foreign", location_id: "l_other" }],
      customers: [{ id: "c_1", organization_id: "o_test", fleet_company_id: "f_foreign" }],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ fleet: true }));
    expect(await deleteFleetCompany("f_foreign")).toEqual({ error: "Fleet company not found." });
    expect(db.writes).toEqual([]);
  });
});
