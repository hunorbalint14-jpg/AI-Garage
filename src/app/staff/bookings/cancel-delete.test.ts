import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/service-plans", () => ({ releaseCoverage: vi.fn() }));
vi.mock("@/lib/booking-messages", () => ({ tellCustomer: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/bay-availability", () => ({ bayCapacityAt: vi.fn().mockResolvedValue({ available: true, totalBays: 3 }), isBayFreeAt: vi.fn(async () => true), visitSlotFree: vi.fn(async () => true) }));
vi.mock("@/lib/location-hours-check", () => ({ checkLocationHoursAt: vi.fn(async () => ({ status: "open" })) }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { tellCustomer } = await import("@/lib/booking-messages");
const { bayCapacityAt } = await import("@/lib/bay-availability");
const { logAudit } = await import("@/lib/audit");
const { cancelBooking, deleteBooking, moveBooking } = await import("./actions");

function setUp(booking: object = {}) {
  const ctx = mockStaffContext({ orgRole: "owner" });
  vi.mocked(requireStaffContext).mockResolvedValue(ctx);
  const db = createTableFake({
    bookings: [{ id: "b_1", location_id: ctx.location.id, status: "scheduled", scheduled_at: "2027-01-05T10:00:00+00:00", duration_minutes: 60, bay_id: null, ...booking }],
    invoices: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  return db.tables;
}
beforeEach(() => vi.clearAllMocks());

describe("cancelBooking", () => {
  it.each([true, false])("cancels, and tells the customer only when asked (%s)", async (tell) => {
    const tables = setUp();
    expect(await cancelBooking("b_1", tell)).toEqual({ success: true });
    expect(tables.bookings[0].status).toBe("cancelled");
    expect(tellCustomer).toHaveBeenCalledTimes(tell ? 1 : 0);
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "booking.cancel" }));
  });

  it("leaves a finished booking alone", async () => {
    const tables = setUp({ status: "complete" });
    expect(await cancelBooking("b_1", true)).toHaveProperty("error");
    expect(tables.bookings[0].status).toBe("complete");
    expect(tellCustomer).not.toHaveBeenCalled();
  });
});

describe("deleteBooking", () => {
  it("won't delete one with money to give back", async () => {
    const tables = setUp({ paid_at: "2027-01-01T00:00:00Z", paid_amount_pence: 5000 });
    expect(await deleteBooking("b_1")).toEqual({ error: expect.stringContaining("£50.00") });
    expect(tables.bookings).toHaveLength(1);
  });

  it("deletes the rest, and records it", async () => {
    const tables = setUp();
    await deleteBooking("b_1");
    expect(tables.bookings).toHaveLength(0);
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "booking.delete", entityId: "b_1" }));
  });
});

describe("moveBooking", () => {
  it.each([
    ["a new time", "2027-01-05T12:00", true, 1],
    ["the same time", "2027-01-05T10:00", true, 0],
    ["a new time nobody asked to send", "2027-01-05T12:00", false, 0],
  ])("%s", async (_name, scheduledAt, notifyCustomer, told) => {
    const tables = setUp({ confirmed_at: "2027-01-01T00:00:00Z" });
    expect(await moveBooking({ bookingId: "b_1", scheduledAt, notifyCustomer })).toEqual({ success: true });
    // They confirmed the old time.
    expect(tables.bookings[0].confirmed_at === null).toBe(scheduledAt !== "2027-01-05T10:00");
    expect(tellCustomer).toHaveBeenCalledTimes(told);
  });

  it("asks before moving to a time when every bay is busy, then does it", async () => {
    vi.mocked(bayCapacityAt).mockResolvedValue({ available: false, totalBays: 3, occupiedBays: 3, freeBays: 0 });
    const tables = setUp();
    const move = { bookingId: "b_1", scheduledAt: "2027-01-05T12:00", notifyCustomer: true };
    expect(await moveBooking(move)).toEqual({ timeWarning: "All 3 bays are already busy then." });
    expect(bayCapacityAt).toHaveBeenCalledWith(expect.objectContaining({ excludeBookingId: "b_1" }));
    expect(tables.bookings[0].scheduled_at).toBe("2027-01-05T10:00:00+00:00");
    expect(tellCustomer).not.toHaveBeenCalled();
    expect(await moveBooking({ ...move, confirmTime: true })).toEqual({ success: true });
  });
});
