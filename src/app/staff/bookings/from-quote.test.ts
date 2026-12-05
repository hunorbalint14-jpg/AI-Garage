import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #39: createBooking took fromQuoteId from form data unchecked,
// and startBooking copied that quote's line items into the new job, so staff
// of one garage could read another garage's quote through their own job.

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(),
  tenantPortalUrl: vi.fn(() => "https://portal.test"),
  renderBrandedEmail: vi.fn(() => ({ html: "", text: "" })),
  paragraphsToHtml: vi.fn(() => ""),
}));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/account", () => ({ checkCredit: vi.fn().mockResolvedValue({ state: "ok" }) }));
vi.mock("@/lib/location-hours-check", () => ({ checkLocationHoursAt: vi.fn().mockResolvedValue({ status: "ok" }) }));
vi.mock("@/lib/bay-availability", () => ({ isBayFreeAt: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/vehicle-fuel", () => ({ resolveVehicleHighVoltage: vi.fn().mockResolvedValue(false) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { createBooking, startBooking } = await import("./actions");

function fixture() {
  return createTableFake({
    customers: [{ id: "c_1", organization_id: "o_test", full_name: "Cust", email: null, phone: null }],
    organizations: [{ id: "o_test", name: "Test Garage", phone: null, logo_url: null }],
    locations: [{ id: "l_test", address: null }],
    quotes: [
      { id: "q_ours", location_id: "l_test", organization_id: "o_test", customer_id: "c_1", approved_item_ids: [] },
      { id: "q_other_customer", location_id: "l_test", organization_id: "o_test", customer_id: "c_2", approved_item_ids: [] },
      { id: "q_other_branch", location_id: "l_other", organization_id: "o_test", customer_id: "c_1", approved_item_ids: [] },
      { id: "q_victim", location_id: "l_victim", organization_id: "o_victim", customer_id: "c_v", approved_item_ids: [] },
    ],
    quote_items: [
      { id: "qi_v", quote_id: "q_victim", description: "Victim secret line", type: "labour", quantity: 1, unit_price: 999, sort_order: 0 },
    ],
    bookings: [
      // Written before the createBooking check existed.
      {
        id: "b_legacy",
        location_id: "l_test",
        customer_id: "c_1",
        vehicle_id: null,
        service_id: null,
        assigned_to: null,
        type: "repair",
        notes: null,
        status: "scheduled",
        from_quote_id: "q_victim",
      },
    ],
    jobs: [],
    job_items: [],
  });
}

function bookingForm(fromQuoteId: string) {
  const fd = new FormData();
  fd.set("customerId", "c_1");
  fd.set("scheduledAt", "2026-06-01T10:00:00Z");
  fd.set("type", "repair");
  fd.set("fromQuoteId", fromQuoteId);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
});

describe("createBooking fromQuoteId", () => {
  it.each([
    ["another tenant's quote", "q_victim"],
    ["a quote at another branch", "q_other_branch"],
    ["another customer's quote", "q_other_customer"],
    ["a quote that does not exist", "q_missing"],
  ])("refuses %s and creates no booking", async (_label, quoteId) => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const res = await createBooking(bookingForm(quoteId));
    expect(res).toEqual({ error: "Quote not found for this customer." });
    expect(db.writes.filter((w) => w.table === "bookings")).toEqual([]);
  });

  it("links this branch's quote for the same customer", async () => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    await createBooking(bookingForm("q_ours"));
    expect(db.writes).toContainEqual(
      expect.objectContaining({ table: "bookings", op: "insert", values: expect.objectContaining({ from_quote_id: "q_ours" }) }),
    );
  });
});

describe("startBooking quote seeding", () => {
  it("does not copy another tenant's quote items into the job", async () => {
    const db = fixture();
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const res = await startBooking("b_legacy");
    // Reached the seeding step: the job was created.
    expect(res).not.toHaveProperty("error");
    expect(db.writes).toContainEqual(expect.objectContaining({ table: "jobs", op: "insert" }));
    const itemInserts = db.writes.filter((w) => w.table === "job_items");
    expect(JSON.stringify(itemInserts)).not.toContain("Victim secret line");
  });
});
