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
vi.mock("@/lib/bay-availability", () => ({
  bayCapacityAt: vi.fn().mockResolvedValue({ available: true, occupiedBays: 0, totalBays: 1 }),
}));
vi.mock("@/lib/location-hours-check", () => ({ checkLocationHoursAt: vi.fn().mockResolvedValue({ message: null }) }));
vi.mock("@/lib/service-plans", () => ({
  getCustomerPlanState: vi.fn().mockResolvedValue(null),
  evaluateCoverage: vi.fn(() => ({ kind: "none" })),
  reserveCoverage: vi.fn(),
  computeMemberDiscount: vi.fn(() => 0),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { requestBooking } = await import("./actions");

function fixture() {
  return createTableFake({
    locations: [
      {
        id: "l_1",
        name: "Main",
        slug: "smith-motors",
        organization_id: "o_1",
        organization: { id: "o_1", name: "Smith Motors", phone: null, stripe_account_id: null, stripe_charges_enabled: false },
      },
    ],
    customers: [{ id: "c_me", organization_id: "o_1", user_id: "u_cust", full_name: "Me", email: "me@example.test", phone: null }],
    vehicles: [
      { id: "v_mine", customer_id: "c_me", organization_id: "o_1" },
      { id: "v_neighbour", customer_id: "c_other", organization_id: "o_1" },
      { id: "v_other_tenant", customer_id: "c_x", organization_id: "o_2" },
    ],
    services: [{ id: "s_1", location_id: "l_1", name: "Service", category: "service", price: 0, duration_minutes: 120, pre_purchase: false }],
    bookings: [],
  });
}

function form(vehicleId: string) {
  const fd = new FormData();
  fd.set("vehicleId", vehicleId);
  fd.set("serviceId", "s_1");
  fd.set("scheduledAt", "2026-06-01T10:00");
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

  it("books the customer's own vehicle for the service's full length", async () => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    await requestBooking(form("v_mine"));
    expect(db.writes).toContainEqual(
      expect.objectContaining({ table: "bookings", op: "insert", values: expect.objectContaining({ vehicle_id: "v_mine", duration_minutes: 120 }) }),
    );
  });
});
