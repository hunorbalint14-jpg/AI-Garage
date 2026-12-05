import { describe, it, expect } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { resolveCallerVehicle } from "./vehicle";

// AI Scan alert #36: the phone receptionist upserted vehicles with
// ignoreDuplicates: false, so quoting someone else's plate moved that car to
// the caller's customer record.

const base = { organizationId: "o_1", locationId: "l_1", customerId: "c_caller" };

function world() {
  return createTableFake({
    vehicles: [
      { id: "v_mine", organization_id: "o_1", location_id: "l_1", customer_id: "c_caller", registration: "AB12CDE" },
      { id: "v_theirs", organization_id: "o_1", location_id: "l_1", customer_id: "c_owner", registration: "XY99ZZZ" },
      { id: "v_unowned", organization_id: "o_1", location_id: "l_1", customer_id: null, registration: "NN11NNN" },
      { id: "v_other_org", organization_id: "o_2", location_id: "l_9", customer_id: "c_x", registration: "OT12HER" },
    ],
  });
}

describe("resolveCallerVehicle", () => {
  it("uses the caller's own vehicle", async () => {
    const db = world();
    expect(await resolveCallerVehicle(db.admin as never, { ...base, registration: "AB12CDE" })).toEqual({
      vehicleId: "v_mine",
      onFileForSomeoneElse: false,
    });
  });

  it("never reassigns another customer's vehicle to the caller", async () => {
    const db = world();
    expect(await resolveCallerVehicle(db.admin as never, { ...base, registration: "XY99ZZZ" })).toEqual({
      vehicleId: null,
      onFileForSomeoneElse: true,
    });
    expect(db.tables.vehicles.find((v) => v.id === "v_theirs")?.customer_id).toBe("c_owner");
    expect(db.writes).toEqual([]);
  });

  it("doesn't claim an unowned vehicle either", async () => {
    const db = world();
    const res = await resolveCallerVehicle(db.admin as never, { ...base, registration: "NN11NNN" });
    expect(res).toEqual({ vehicleId: null, onFileForSomeoneElse: true });
    expect(db.tables.vehicles.find((v) => v.id === "v_unowned")?.customer_id).toBeNull();
  });

  it("creates a new vehicle for an unknown registration (another org's plate counts as unknown)", async () => {
    const db = world();
    const res = await resolveCallerVehicle(db.admin as never, { ...base, registration: "OT12HER" });
    expect(res.onFileForSomeoneElse).toBe(false);
    expect(res.vehicleId).toBeTruthy();
    expect(db.tables.vehicles).toContainEqual(
      expect.objectContaining({ organization_id: "o_1", customer_id: "c_caller", registration: "OT12HER" }),
    );
    expect(db.tables.vehicles.find((v) => v.id === "v_other_org")?.customer_id).toBe("c_x");
  });

  it("does nothing without a registration", async () => {
    const db = world();
    expect(await resolveCallerVehicle(db.admin as never, { ...base, registration: null })).toEqual({
      vehicleId: null,
      onFileForSomeoneElse: false,
    });
    expect(db.writes).toEqual([]);
  });
});
