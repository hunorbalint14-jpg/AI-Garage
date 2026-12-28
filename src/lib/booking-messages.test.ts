import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(),
  sendEmailBatch: vi.fn(async (m: unknown[]) => m.map(() => ({ success: true }))),
  tenantPortalUrl: (slug: string, path = "") => `https://${slug}.test${path}`,
}));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/staff-notifications", () => ({ createStaffNotification: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail, sendEmailBatch } = await import("@/lib/email");
const { sendSms } = await import("@/lib/sms");
const { createStaffNotification } = await import("@/lib/staff-notifications");
const { tellCustomer, tellGarage } = await import("./booking-messages");
const { notifyGarage } = await import("./notify-garage");

function setUp(booking: object = {}) {
  const db = createTableFake({
    bookings: [
      {
        id: "b_1", type: "mot", status: "scheduled", scheduled_at: "2027-01-05T10:00:00Z", notes: null, paid_at: null,
        paid_amount_pence: null, covered_by_plan: false, buyer_agreed_at: null, visit_postcode: null, visit_address: null,
        visit_fee: null, location_id: "l_1", service: { name: "MOT test" },
        customer: { full_name: "Jo Bloggs", email: "jo@example.test", phone: "07700900001" }, vehicle: { registration: "AB12CDE" },
        location: { name: "Sutton", address: "1 Garage Lane", organization: { id: "o_1", slug: "acme", name: "Acme", phone: "01234" } },
        ...booking,
      },
    ],
    invoices: [],
    org_users: [{ user_id: "u_1", organization_id: "o_1" }, { user_id: "u_2", organization_id: "o_1" }, { user_id: "u_x", organization_id: "o_2" }],
    location_users: [{ user_id: "u_2", location_id: "l_1" }],
  });
  const auth = { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@acme.test` } } }) } };
  vi.mocked(createAdminClient).mockReturnValue({ ...db.admin, auth } as never);
}
const garageEmails = () => vi.mocked(sendEmailBatch).mock.lastCall![0];

beforeEach(() => vi.clearAllMocks());

describe("tellGarage", () => {
  it("tells every manager of this garage about a paid booking, and the branch's bell", async () => {
    setUp({ paid_at: "2027-01-01T00:00:00Z", paid_amount_pence: 5485 });
    await tellGarage("b_1", "new", "07700900999");
    expect(garageEmails().map((m) => m.to)).toEqual(["u_1@acme.test", "u_2@acme.test"]);
    expect(garageEmails()[0].text).toContain("Sutton");
    expect(garageEmails()[0].text).toContain("Paid online: £54.85");
    expect(garageEmails()[0].text).toContain("Phone given with this booking: 07700900999");
    expect(createStaffNotification).toHaveBeenCalledWith(expect.objectContaining({ kind: "booking.new", locationId: "l_1", href: "/staff/bookings/b_1" }));
  });

  it("says a refund is due when a paid booking is cancelled", async () => {
    setUp({ status: "cancelled", paid_at: "2027-01-01T00:00:00Z", paid_amount_pence: 5485 });
    await tellGarage("b_1", "cancelled");
    expect(garageEmails()[0].text).toContain("a refund is due. Refund it here: https://acme.test/staff/bookings/b_1");
  });

  it("rings the bell even when the emails fail, and never throws", async () => {
    setUp();
    vi.mocked(sendEmailBatch).mockRejectedValueOnce(new Error("down"));
    await tellGarage("b_1", "asks_time");
    expect(createStaffNotification).toHaveBeenCalledTimes(1);
  });
});

describe("tellCustomer", () => {
  it("confirms by email only, with the branch's address", async () => {
    setUp();
    await tellCustomer("b_1", "confirmed");
    expect(vi.mocked(sendEmail).mock.lastCall![0]).toMatchObject({ to: "jo@example.test", cta: { url: "https://acme.test" } });
    expect(vi.mocked(sendEmail).mock.lastCall![0].text).toContain("1 Garage Lane");
    expect(sendSms).not.toHaveBeenCalled();
  });

  it.each(["cancelled", "moved"] as const)("emails and texts a %s booking", async (change) => {
    setUp();
    await tellCustomer("b_1", change);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendSms).mock.lastCall![0].body).toContain("Sutton");
  });

  it("texts a customer who has no email", async () => {
    setUp({ customer: { full_name: "Jo", email: null, phone: "07700900001" } });
    await tellCustomer("b_1", "moved");
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendSms).toHaveBeenCalledTimes(1);
  });
});

it("notifyGarage emails the branch's staff and the person who made the quote, once each", async () => {
  setUp();
  await notifyGarage({ to: "branch", userId: "u_1", locationId: "l_1", organizationId: "o_1", kind: "quote.approved", subject: "✓ Quote approved", text: "Yes" });
  expect(garageEmails().map((m) => m.to).sort()).toEqual(["u_1@acme.test", "u_2@acme.test"]);
  expect(createStaffNotification).toHaveBeenCalledWith(expect.objectContaining({ title: "Quote approved" }));
});
