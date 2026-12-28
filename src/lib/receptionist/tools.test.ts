import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/bay-availability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bay-availability")>()),
  bayCapacityAt: vi.fn().mockResolvedValue({ available: true }),
}));
vi.mock("@/lib/staff-notifications", () => ({ createStaffNotification: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/dvla", () => ({ lookupVehicle: vi.fn().mockResolvedValue({ success: true, vehicle: { make: "Ford", motExpiry: "2027-01-02" } }) }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { executeReceptionistTool } = await import("./tools");

const open = { open: 0, close: 1440 };
const ctx = {
  locationId: "l_1",
  organizationId: "o_1",
  conversationId: "conv_1",
  customerPhone: "+447700900000",
  weekly: { 0: open, 1: open, 2: open, 3: open, 4: open, 5: open, 6: open },
  specialHours: [],
};
let db: ReturnType<typeof createTableFake>;
const book = (extra: object) =>
  executeReceptionistTool(
    "create_booking",
    { full_name: "Bea Buyer", service_id: "s_check", scheduled_at: "2027-01-05T10:00:00Z", ...extra },
    ctx,
  );

beforeEach(() => {
  db = createTableFake({
    locations: [{ id: "l_1", address: null, inspection_visits: null }],
    services: [{ id: "s_check", location_id: "l_1", name: "Pre-purchase inspection", category: "diagnostics", duration_minutes: 120, pre_purchase: true, active: true }],
    customers: [],
    vehicles: [{ id: "v_seller", organization_id: "o_1", registration: "SE11ER", customer_id: "c_seller", mot_expiry: "2027-08-01" }],
    bookings: [],
    receptionist_conversations: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

describe("receptionist booking an inspection for someone buying a car", () => {
  it("won't book without the registration and the buyer's agreement", async () => {
    expect((await book({ buyer_agreed: true })).bookingId).toBeUndefined();
    const asked = await book({ registration: "AB19 CDE" });
    expect(asked.bookingId).toBeUndefined();
    expect(asked.result).toContain("The seller has agreed");
    expect(db.tables.customers).toHaveLength(0);
  });

  it("adds the car without an owner, and passes on that its MOT runs out first", async () => {
    const { bookingId, result } = await book({ registration: "ab19 cde", buyer_agreed: true });
    expect(db.tables.vehicles[1]).toMatchObject({ registration: "AB19CDE" });
    expect(db.tables.vehicles[1].customer_id).toBeUndefined();
    expect(db.tables.bookings[0]).toMatchObject({ id: bookingId, service_id: "s_check", buyer_agreed_at: expect.any(String) });
    expect(result).toContain("MOT ends on 2 January 2027");
  });

  it("leaves the seller's car with the seller, and doesn't mention them", async () => {
    const { result } = await book({ registration: "SE11ER", buyer_agreed: true });
    expect(db.tables.bookings[0].vehicle_id).toBe("v_seller");
    expect(db.tables.vehicles[0].customer_id).toBe("c_seller");
    expect(result).not.toMatch(/confirm the vehicle|on file/i);
  });

  it("leaves a visit to the seller for the garage to arrange", async () => {
    const services = async () => (await executeReceptionistTool("list_services", {}, ctx)).result;
    expect(await services()).toContain("has to be brought to the garage");

    db.tables.locations[0].inspection_visits = { place: "both" };
    expect(await services()).toContain("hand_off");
    expect((await book({ registration: "AB19 CDE", buyer_agreed: true })).bookingId).toBeDefined();

    db.tables.locations[0].inspection_visits = { place: "seller" };
    const refused = await book({ registration: "AB19 CDE", buyer_agreed: true });
    expect(refused.bookingId).toBeUndefined();
    expect(refused.result).toContain("hand_off");
  });
});

// Issue #791. phone_e164 is a generated column, so the fake needs it spelled out.
describe("whose number it is", () => {
  const onFile = (id: string, full_name: string) => ({ id, organization_id: "o_1", full_name, phone: "07700 900000", phone_e164: "+447700900000" });
  const bookAs = async (full_name: string) => {
    await book({ registration: "AB19 CDE", buyer_agreed: true, full_name });
    return db.tables.bookings[0] as { customer_id: string; notes: string };
  };

  it("recognises a customer whose number staff typed another way", async () => {
    db.tables.customers = [onFile("c_bea", "Bea Buyer")];
    expect((await bookAs("Bea")).customer_id).toBe("c_bea");
    expect(db.tables.customers).toHaveLength(1);
  });

  it("goes by the name when two customers share a number", async () => {
    db.tables.customers = [onFile("c_al", "Al Buyer"), onFile("c_bea", "Bea Buyer")];
    expect(await bookAs("bea buyer")).toMatchObject({ customer_id: "c_bea", notes: "Booked by AI receptionist" });
  });

  it("asks the garage to check when the name matches neither, and adds no third", async () => {
    db.tables.customers = [onFile("c_al", "Al Buyer"), onFile("c_bea", "Bea Buyer")];
    expect((await bookAs("Cy")).notes).toContain("on file for Al Buyer and Bea Buyer");
    expect(db.tables.customers).toHaveLength(2);
  });
});
