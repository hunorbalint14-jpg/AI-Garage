import { describe, it, expect, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

// Issue #743: the branch was looked up by the garage's web address, so bookings
// at any other branch couldn't be cancelled or moved.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-tenant-slug": "acme" }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/redis", () => ({ cacheGet: async () => null, cacheSet: async () => {}, cacheDel: async () => {} }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u_1", email: "me@example.test" } } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(), tenantPortalUrl: vi.fn() }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/service-plans", () => ({ releaseCoverage: vi.fn() }));
vi.mock("@/lib/booking-refund", () => ({ onlinePaymentToRefund: vi.fn(async () => null) }));
vi.mock("@/lib/bay-availability", () => ({ SLOT_TAKEN: "Taken." }));
vi.mock("@/lib/visit-fee", () => ({ loadVisitBranch: vi.fn() }));
vi.mock("@/lib/location-hours-check", () => ({ checkLocationHoursAt: vi.fn(async () => ({ message: null })) }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { cancelCustomerBooking, rescheduleCustomerBooking } = await import("./booking-actions");

describe("cancelCustomerBooking", () => {
  it("works at any branch of this garage, and at no other garage", async () => {
    const branch = (id: string, organization_id: string) => ({
      id,
      slug: `branch-${id}`,
      name: id,
      organization_id,
      organization: { id: organization_id, slug: "acme", name: "Acme", phone: null },
    });
    const booking = (id: string, location_id: string) => ({
      id,
      location_id,
      customer_id: "c_1",
      status: "scheduled",
      type: "mot",
      scheduled_at: "2027-01-05T10:00:00Z",
    });
    const locations = [branch("north", "o_1"), branch("south", "o_1"), branch("rival", "o_2")];
    const db = createTableFake({
      organizations: [{ id: "o_1", slug: "acme", name: "Acme", primary_location_id: "north", locations: locations.slice(0, 2) }],
      locations,
      customers: [{ id: "c_1", organization_id: "o_1", user_id: "u_1", email: "me@example.test", full_name: "Me", phone: null }],
      bookings: [booking("b_north", "north"), booking("b_south", "south"), booking("b_rival", "rival")],
      org_users: [],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await cancelCustomerBooking("b_north")).toEqual({ success: true });
    expect(await cancelCustomerBooking("b_south")).toEqual({ success: true });
    expect(await cancelCustomerBooking("b_rival")).toEqual({ error: "Not found." });
    expect(db.tables.bookings.map((b) => b.status)).toEqual(["cancelled", "cancelled", "scheduled"]);
  });
});

// Issue #789: a page opened earlier could still move into a slot that had
// filled up, and a move that wasn't saved said it was.
describe("rescheduleCustomerBooking", () => {
  const setUp = (moved: unknown, error: unknown = null) => {
    const location = { id: "l_1", name: "Main", organization_id: "o_1", organization: { id: "o_1", slug: "acme", name: "Acme", phone: null } };
    const db = createTableFake({
      organizations: [{ id: "o_1", slug: "acme", name: "Acme", primary_location_id: "l_1", locations: [location] }],
      locations: [location],
      customers: [{ id: "c_1", organization_id: "o_1", user_id: "u_1", email: "me@example.test" }],
      bookings: [{ id: "b_1", location_id: "l_1", customer_id: "c_1", status: "scheduled", type: "mot", scheduled_at: "2097-01-05T10:00:00Z" }],
    });
    db.admin.rpc.mockResolvedValue({ data: moved, error });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    return db.admin.rpc;
  };

  it.each([
    ["moved", null, { success: true }],
    ["full", null, { error: "Taken." }],
    ["closed", null, { error: expect.stringContaining("couldn't change") }],
    [null, { message: "down" }, { error: expect.stringContaining("couldn't change") }],
  ])("answers what the database did: %s", async (moved, error, answer) => {
    setUp(moved, error);
    expect(await rescheduleCustomerBooking("b_1", "2097-01-06T10:00")).toEqual(answer);
  });

  it("refuses a time that has passed", async () => {
    const rpc = setUp("moved");
    expect(await rescheduleCustomerBooking("b_1", "2020-01-06T10:00")).toEqual({ error: expect.stringContaining("passed") });
    expect(rpc).not.toHaveBeenCalled();
  });
});
