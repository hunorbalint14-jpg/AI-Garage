import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #31: requestBooking stored whatever vehicleId the form sent,
// so a signed-in customer could attach another customer's (or tenant's)
// vehicle to their booking and read its registration back.

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => (k === "x-tenant-slug" ? "smith-motors" : null) }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u_cust", email: "me@example.test" } } }) },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripe: {}, platformFeePence: vi.fn(), tenantOrigin: vi.fn() }));
vi.mock("@/lib/bay-availability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/bay-availability")>()),
 
  bayCapacityAt: vi.fn().mockResolvedValue({ available: true, occupiedBays: 0, totalBays: 1 }),
}));
vi.mock("@/lib/location-hours-check", () => ({ checkLocationHoursAt: vi.fn().mockResolvedValue({ message: null }) }));
vi.mock("@/lib/dvla", () => ({ lookupVehicle: vi.fn().mockResolvedValue({ success: false, error: "off" }) }));
vi.mock("@/lib/service-plans", () => ({
  getCustomerPlanState: vi.fn().mockResolvedValue(null),
  evaluateCoverage: vi.fn(() => ({ kind: "none" })),
  reserveCoverage: vi.fn(),
  computeMemberDiscount: vi.fn(() => 0),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { requestBooking } = await import("./actions");

function fixture() {
  const main = { id: "l_1", name: "Main", slug: "smith-motors-main" };
  return createTableFake({
    organizations: [{ id: "o_1", slug: "smith-motors", name: "Smith Motors", primary_location_id: "l_1", locations: [main] }],
    locations: [
      {
        ...main,
        organization_id: "o_1",
        organization: { id: "o_1", name: "Smith Motors", phone: null, stripe_account_id: null, stripe_charges_enabled: false },
      },
    ],
    customers: [{ id: "c_me", organization_id: "o_1", user_id: "u_cust", full_name: "Me", email: "me@example.test", phone: null }],
    vehicles: [
      { id: "v_mine", customer_id: "c_me", organization_id: "o_1" },
      { id: "v_neighbour", customer_id: "c_other", organization_id: "o_1", registration: "SE11ER" },
      { id: "v_other_tenant", customer_id: "c_x", organization_id: "o_2" },
    ],
    services: [{ id: "s_check", location_id: "l_1", name: "Pre-purchase inspection", category: "diagnostics", price: 0, duration_minutes: 120, pre_purchase: true }, { id: "s_1", location_id: "l_1", name: "Service", category: "service", price: 0, duration_minutes: 120, pre_purchase: false }],
    bookings: [],
  });
}

function form(vehicleId: string) {
  const fd = new FormData();
  fd.set("vehicleId", vehicleId);
  fd.set("serviceId", "s_1");
  fd.set("scheduledAt", "2099-06-01T10:00");
  return fd;
}

beforeEach(() => vi.clearAllMocks());

describe("requestBooking vehicle ownership", () => {
  it.each([
    ["another customer's vehicle", "v_neighbour"],
    ["another tenant's vehicle", "v_other_tenant"],
    ["an unknown vehicle", "v_missing"],
  ])("refuses %s and creates no booking", async (_label, vehicleId) => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await requestBooking(form(vehicleId))).toEqual({ error: "Selected vehicle not found." });
    expect(db.writes.filter((w) => w.table === "bookings")).toEqual([]);
  });

  it.each(["2020-06-01T10:00", "not a date"])("refuses %s as a time", async (scheduledAt) => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const fd = form("v_mine");
    fd.set("scheduledAt", scheduledAt);
    expect(await requestBooking(fd)).toHaveProperty("error");
    expect(db.writes).toEqual([]);
  });

  it("books the customer's own vehicle for the service's full length", async () => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    await requestBooking(form("v_mine"));
    expect(db.writes).toContainEqual(
      expect.objectContaining({ table: "bookings", op: "insert", values: expect.objectContaining({ vehicle_id: "v_mine", duration_minutes: 120 }) }),
    );
  });
});

describe("requestBooking for a car the customer wants to buy", () => {
  const buying = (registration: string, agreed = true) => {
    const fd = form("");
    fd.set("serviceId", "s_check");
    fd.set("registration", registration);
    if (agreed) for (const name of ["sellerAgreed", "goAhead"]) fd.set(name, "on");
    return fd;
  };

  it.each([
    ["without a registration", buying("")],
    ["without both ticks", buying("AB19CDE", false)],
  ])("refuses %s", async (_label, fd) => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await requestBooking(fd)).toHaveProperty("error");
    expect(db.writes).toEqual([]);
  });

  it("puts a new car on file without an owner", async () => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await requestBooking(buying("ab19 cde"))).toEqual({ success: true });
    const car = db.tables.vehicles.find((v) => v.registration === "AB19CDE")!;
    expect(car.customer_id).toBeUndefined();
    expect(db.tables.bookings[0]).toMatchObject({ vehicle_id: car.id, buyer_agreed_at: expect.any(String) });
  });

  it("books the seller's car without changing its owner or saying it's on file", async () => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await requestBooking(buying("SE11 ER"))).toEqual({ success: true });
    expect(db.tables.bookings[0].vehicle_id).toBe("v_neighbour");
    expect(db.tables.vehicles.find((v) => v.id === "v_neighbour")!.customer_id).toBe("c_other");
  });
});
