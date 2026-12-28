import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({}));
vi.mock("@/lib/sms", () => ({}));
vi.mock("@/lib/account", () => ({ checkCredit: vi.fn().mockResolvedValue({ state: "ok" }) }));
vi.mock("@/lib/location-hours-check", () => ({ checkLocationHoursAt: vi.fn() }));
vi.mock("@/lib/bay-availability", () => ({ bayCapacityAt: vi.fn(), isBayFreeAt: vi.fn() }));
vi.mock("@/lib/vehicle-fuel", () => ({ resolveVehicleHighVoltage: vi.fn().mockResolvedValue(false) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { isBayFreeAt } = await import("@/lib/bay-availability");
const { startWalkIn, updateBookingDetails } = await import("./actions");

const service = (id: string, name: string, over = {}) => ({
  id,
  name,
  location_id: "l_test",
  active: true,
  pre_purchase: false,
  price: 60,
  vat_included: true,
  vat_treatment: "standard",
  ...over,
});

function setup(booking: Record<string, unknown> = {}) {
  const fake = createTableFake({
    customers: [{ id: "c_1", organization_id: "o_test", full_name: "Cust", email: null, phone: null }],
    organizations: [{ id: "o_test", name: "Test Garage", phone: null, logo_url: null, vat_registered: true }],
    locations: [{ id: "l_test", address: null }],
    vehicles: [
      { id: "v_1", customer_id: "c_1", organization_id: "o_test", registration: "AA11AAA" },
      { id: "v_2", customer_id: "c_1", organization_id: "o_test", registration: "BB22BBB" },
      { id: "v_theirs", customer_id: "c_2", organization_id: "o_test", registration: "CC33CCC" },
    ],
    services: [
      service("s_mot", "MOT"),
      service("s_full", "Full service"),
      service("s_inspect", "Inspection", { pre_purchase: true }),
      service("s_other_branch", "Elsewhere", { location_id: "l_other" }),
    ],
    bookings: [
      {
        id: "b_1",
        location_id: "l_test",
        customer_id: "c_1",
        vehicle_id: "v_1",
        service_id: "s_mot",
        type: "MOT",
        notes: "Old",
        status: "scheduled",
        scheduled_at: "2099-06-01T10:00:00Z",
        duration_minutes: 60,
        bay_id: "bay_1",
        paid_at: null,
        covered_by_plan: false,
        from_quote_id: null,
        service: { pre_purchase: false },
        ...booking,
      },
    ],
    bays: [{ id: "bay_1", location_id: "l_test" }],
    jobs: [],
    job_items: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(fake.admin as never);
  return fake;
}

const form = (values: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isBayFreeAt).mockResolvedValue(true);
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
});

describe("updateBookingDetails", () => {
  it("changes the service, car, length and notes", async () => {
    const { tables } = setup();
    const result = await updateBookingDetails("b_1", form({ serviceId: "s_full", durationMinutes: "120", vehicleId: "v_2", notes: " Waiting " }));
    expect(result).toEqual({ success: true });
    expect(tables.bookings[0]).toMatchObject({ service_id: "s_full", type: "Full service", duration_minutes: 120, vehicle_id: "v_2", notes: "Waiting" });
  });

  it("changes nothing when the bay is busy for the longer time", async () => {
    const { tables } = setup();
    vi.mocked(isBayFreeAt).mockResolvedValue(false);
    expect(await updateBookingDetails("b_1", form({ serviceId: "s_full", durationMinutes: "120", notes: "New" }))).toHaveProperty("error");
    expect(tables.bookings[0]).toMatchObject({ service_id: "s_mot", duration_minutes: 60, notes: "Old" });
  });

  it.each([
    ["paid for", { paid_at: "2026-01-01" }],
    ["on a plan", { covered_by_plan: true }],
    ["from a quote", { from_quote_id: "q_1" }],
    ["a buyer's inspection", { service: { pre_purchase: true } }],
  ])("keeps the service when it is %s, but still saves notes", async (_, booking) => {
    const { tables } = setup(booking);
    expect(await updateBookingDetails("b_1", form({ serviceId: "s_full", notes: "New" }))).toHaveProperty("error");
    expect(await updateBookingDetails("b_1", form({ notes: "New" }))).toEqual({ success: true });
    expect(tables.bookings[0]).toMatchObject({ service_id: "s_mot", vehicle_id: "v_1", notes: "New" });
  });

  it.each([
    ["another customer's car", { vehicleId: "v_theirs" }],
    ["another branch's service", { serviceId: "s_other_branch" }],
    ["a buyer's inspection", { serviceId: "s_inspect" }],
  ])("refuses %s", async (_, values) => {
    const { tables } = setup();
    expect(await updateBookingDetails("b_1", form({ notes: "New", ...values }))).toHaveProperty("error");
    expect(tables.bookings[0]).toMatchObject({ service_id: "s_mot", vehicle_id: "v_1", notes: "Old" });
  });

  it("refuses once work has started, and other branches' bookings", async () => {
    setup({ status: "in_progress" });
    expect(await updateBookingDetails("b_1", form({ notes: "New" }))).toHaveProperty("error");
    setup({ location_id: "l_other" });
    expect(await updateBookingDetails("b_1", form({ notes: "New" }))).toEqual({ error: "Booking not found." });
  });
});

describe("startWalkIn", () => {
  it("books the car in now and opens its job card", async () => {
    const { tables } = setup();
    const result = await startWalkIn(form({ customerId: "c_1", vehicleId: "v_2", serviceId: "s_mot", type: "MOT", durationMinutes: "45", scheduledAt: "2020-01-01T10:00" }));
    const booking = tables.bookings[1];
    expect(booking).toMatchObject({ status: "in_progress", vehicle_id: "v_2", duration_minutes: 45 });
    expect(Math.abs(Date.now() - +new Date(booking.scheduled_at as string))).toBeLessThan(120_000);
    expect(tables.jobs).toMatchObject([{ vehicle_id: "v_2", description: "MOT", booking_id: booking.id }]);
    expect(result).toMatchObject({ success: true, jobId: tables.jobs[0].id });
  });

  it("needs a car", async () => {
    const { tables } = setup();
    expect(await startWalkIn(form({ customerId: "c_1", type: "MOT" }))).toHaveProperty("error");
    expect(tables.jobs).toHaveLength(0);
  });
});
