import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
  tenantPortalUrl: vi.fn(() => "https://portal.test"),
  renderBrandedEmail: vi.fn(() => ""),
  paragraphsToHtml: vi.fn(() => ""),
}));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/account", () => ({ checkCredit: vi.fn().mockResolvedValue({ state: "ok" }) }));
vi.mock("@/lib/location-hours-check", () => ({ checkLocationHoursAt: vi.fn().mockResolvedValue({ status: "ok" }) }));
vi.mock("@/lib/bay-availability", () => ({ bayCapacityAt: vi.fn().mockResolvedValue({ available: true, totalBays: 3 }), isBayFreeAt: vi.fn().mockResolvedValue(true), visitSlotFree: vi.fn() }));
vi.mock("@/lib/vehicle-owner", () => ({ findOrAddBuyersCar: vi.fn().mockResolvedValue({ id: "v_1", registration: "AB19CDE" }) }));
vi.mock("@/lib/vehicle-fuel", () => ({ resolveVehicleHighVoltage: vi.fn().mockResolvedValue(false) }));
vi.mock("@/lib/service-plans", () => ({ releaseCoverage: vi.fn() }));
vi.mock("@/lib/booking-pay", () => ({ inspectionToPay: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/app/staff/invoices/actions", () => ({ refundInvoice: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail, renderBrandedEmail } = await import("@/lib/email");
const { inspectionToPay } = await import("@/lib/booking-pay");
const { visitSlotFree } = await import("@/lib/bay-availability");
const { refundInvoice } = await import("@/app/staff/invoices/actions");
const { assignBay, createBooking, markVisitWasted, moveBooking, setVisitFee, startBooking } = await import("./actions");

const visit = {
  id: "b_1",
  location_id: "l_test",
  customer_id: "c_1",
  vehicle_id: "v_1",
  service_id: "s_1",
  type: "diagnostics",
  status: "scheduled",
  scheduled_at: "2027-01-05T10:00:00.000Z",
  duration_minutes: 120,
  visit_postcode: "SM1 4AB",
  visit_address: "12 High Street",
  visit_fee: 36,
  visit_travel_minutes: 30,
  paid_at: null as string | null,
  paid_amount_pence: null as number | null,
  covered_by_plan: false,
  customer: { full_name: "Bea Buyer", email: "bea@example.test", phone: null },
  vehicle: { registration: "AB19CDE" },
  service: { vat_treatment: "standard" },
};
const paid = { paid_at: "2027-01-01T00:00:00Z", paid_amount_pence: 15600 };

function setUp(booking: Partial<typeof visit> = {}, place = "both", vatRegistered = true) {
  const db = createTableFake({
    organizations: [{ id: "o_test", name: "Test Garage", vat_registered: vatRegistered }],
    locations: [{ id: "l_test", address: "1 Garage Lane", inspection_visits: { place, travelMinutes: 45, atOnce: 1 } }],
    customers: [{ id: "c_1", organization_id: "o_test", full_name: "Bea Buyer", email: "bea@example.test", phone: null }],
    services: [{ id: "s_1", location_id: "l_test", name: "Inspection", price: 120, vat_included: true, vat_treatment: "standard", pre_purchase: true }],
    bays: [{ id: "bay_1", location_id: "l_test" }],
    bookings: [{ ...visit, ...booking }],
    invoices: [{ id: "i_1", booking_id: "b_1", status: "paid" }],
    credit_notes: [],
    jobs: [],
    job_items: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  return db.tables;
}
const emailText = () => vi.mocked(sendEmail).mock.calls[0][0].text;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
  vi.mocked(visitSlotFree).mockResolvedValue(true);
  vi.mocked(refundInvoice).mockResolvedValue({ success: true });
});

describe("staff booking a visit", () => {
  const book = (values: Record<string, string> = {}) => {
    const fd = new FormData();
    const all = {
      customerId: "c_1", scheduledAt: "2027-01-05T10:00", durationMinutes: "120", type: "Inspection", serviceId: "s_1",
      buyersCarRegistration: "AB19CDE", sendConfirmation: "on", inspectAt: "seller", bayId: "bay_1", visitPostcode: "sm14ab",
      visitAddress: "12 High Street", sellerName: "Sam", sellerPhone: "07700900123", visitFee: "36", ...values,
    };
    for (const [k, v] of Object.entries(all)) fd.set(k, v);
    return createBooking(fd);
  };

  it("takes no bay, keeps the drive free and tells the buyer where and how much", async () => {
    const tables = setUp();
    expect(await book()).toHaveProperty("success");
    expect(tables.bookings[1]).toMatchObject({ bay_id: null, visit_postcode: "SM1 4AB", seller_name: "Sam", visit_fee: 36, visit_travel_minutes: 45 });
    expect(vi.mocked(visitSlotFree)).toHaveBeenCalledWith(expect.objectContaining({ travelMinutes: 45, atOnce: 1 }));
    expect(emailText()).toContain("We'll come to the car at: 12 High Street, SM1 4AB");
    expect(emailText()).toContain("Call-out fee: £36.00.");
    expect(emailText()).not.toContain("Garage Lane");
  });

  it("asks for payment online when there's something to pay", async () => {
    const tables = setUp();
    await book();
    expect(emailText()).not.toContain("Please pay");
    vi.mocked(inspectionToPay).mockResolvedValueOnce({ pence: 15600, url: "https://pay.test" });
    await book();
    expect(vi.mocked(inspectionToPay)).toHaveBeenLastCalledWith(expect.anything(), tables.bookings[2].id);
    expect(vi.mocked(sendEmail).mock.lastCall![0].text).toContain("Please pay £156.00 online before your appointment: https://pay.test");
    expect(vi.mocked(renderBrandedEmail).mock.lastCall![0]).toMatchObject({ cta: { url: "https://pay.test", label: "Pay £156.00" } });
  });

  it("is refused without a fee, while a mechanic is out, or at a branch that doesn't do visits", async () => {
    const tables = setUp();
    expect(await book({ visitFee: "" })).toEqual({ error: expect.stringContaining("call-out fee") });
    vi.mocked(visitSlotFree).mockResolvedValue(false);
    expect(await book()).toEqual({ error: expect.stringContaining("already out") });
    setUp({}, "garage");
    expect(await book()).toEqual({ error: expect.stringContaining("doesn't do visits") });
    expect(tables.bookings).toHaveLength(1);
  });
});

describe("a booked visit", () => {
  it("can't be put in a bay", async () => {
    const tables = setUp();
    expect(await assignBay("b_1", "bay_1")).toHaveProperty("error");
    expect(await moveBooking({ bookingId: "b_1", bayId: "bay_1" })).toHaveProperty("error");
    expect(await moveBooking({ bookingId: "b_1", scheduledAt: "2027-01-05T12:00" })).toHaveProperty("success");
    expect(tables.bookings[0].bay_id).toBeUndefined();
  });

  it("puts the call-out fee on the job as its own line", async () => {
    let tables = setUp();
    await startBooking("b_1");
    expect(tables.job_items).toMatchObject([
      { description: "Inspection", unit_price: 100 },
      { description: "Call-out fee, visit to SM1 4AB", unit_price: 30, vat_rate: 20 },
    ]);
    tables = setUp(paid);
    await startBooking("b_1");
    expect(tables.job_items).toMatchObject([
      { description: "Inspection (paid online)", unit_price: 0 },
      { description: "Call-out fee, visit to SM1 4AB (paid online)", unit_price: 0 },
    ]);
    // With a plan only the call-out fee was paid; the invoice takes the service off.
    tables = setUp({ ...paid, paid_amount_pence: 3600, covered_by_plan: true });
    await startBooking("b_1");
    expect(tables.job_items).toMatchObject([{ description: "Inspection", unit_price: 100 }, { unit_price: 0 }]);
  });

  it("bills the full advertised prices when the garage isn't VAT registered", async () => {
    const tables = setUp({}, "both", false);
    await startBooking("b_1");
    expect(tables.job_items).toMatchObject([{ unit_price: 120, vat_rate: 0 }, { unit_price: 36, vat_rate: 0 }]);
  });

  it("gets its fee from the garage once, when the distance wasn't known", async () => {
    const tables = setUp({ visit_fee: null as never });
    expect(await setVisitFee("b_1", "")).toHaveProperty("error");
    vi.mocked(inspectionToPay).mockResolvedValueOnce({ pence: 16250, url: "https://pay.test" });
    expect(await setVisitFee("b_1", "42.50")).toHaveProperty("success");
    expect(emailText()).toContain("Please pay £162.50 online");
    expect(tables.bookings[0].visit_fee).toBe(42.5);
    expect(emailText()).toContain("Call-out fee: £42.50.");
    expect(await setVisitFee("b_1", "99")).toHaveProperty("error");
    expect(tables.bookings[0].visit_fee).toBe(42.5);
  });
});

describe("a wasted visit", () => {
  it("paid online: refunds the inspection, keeps the call-out fee and says so", async () => {
    const tables = setUp(paid);
    expect(await markVisitWasted("b_1")).toEqual({ success: true, jobId: undefined });
    expect(vi.mocked(refundInvoice)).toHaveBeenCalledExactlyOnceWith("i_1", expect.objectContaining({ amountPence: 12000 }));
    expect(tables.bookings[0].status).toBe("no_show");
    expect(tables.jobs).toHaveLength(0);
    expect(emailText()).toContain("We've refunded £120.00");
    expect(emailText()).toContain("kept the £36.00 call-out fee");

    // A second click changes nothing.
    expect(await markVisitWasted("b_1")).toHaveProperty("error");
    expect(vi.mocked(refundInvoice)).toHaveBeenCalledTimes(1);
  });

  it("only refunds what hasn't been refunded already", async () => {
    const tables = setUp(paid);
    tables.credit_notes.push({ invoice_id: "i_1", total: 120 });
    expect(await markVisitWasted("b_1")).toHaveProperty("success");
    expect(vi.mocked(refundInvoice)).not.toHaveBeenCalled();
  });

  it("stays booked if the refund fails, so it can be tried again", async () => {
    const tables = setUp(paid);
    vi.mocked(refundInvoice).mockResolvedValue({ error: "Stripe refund failed" });
    expect(await markVisitWasted("b_1")).toEqual({ error: "Stripe refund failed" });
    expect(tables.bookings[0].status).toBe("scheduled");
    expect(vi.mocked(sendEmail)).not.toHaveBeenCalled();
  });

  it("not paid: leaves a finished job with just the call-out fee, ready to invoice", async () => {
    const tables = setUp();
    expect(await markVisitWasted("b_1")).toMatchObject({ success: true, jobId: expect.any(String) });
    expect(vi.mocked(refundInvoice)).not.toHaveBeenCalled();
    expect(tables.jobs).toMatchObject([{ status: "complete", booking_id: "b_1", customer_id: "c_1" }]);
    expect(tables.job_items).toMatchObject([{ description: "Call-out fee, visit to SM1 4AB", unit_price: 30 }]);
  });

  it("isn't for a car that comes to the garage, or another branch's visit", async () => {
    setUp({ visit_postcode: null as never });
    expect(await markVisitWasted("b_1")).toEqual({ error: "Visit not found." });
    const tables = setUp({ location_id: "l_other" });
    expect(await markVisitWasted("b_1")).toEqual({ error: "Visit not found." });
    expect(tables.bookings[0].status).toBe("scheduled");
  });
});
