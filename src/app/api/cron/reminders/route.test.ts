import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/cron/auth", () => ({ isCronAuthorized: () => true }));
vi.mock("@/lib/platform/cron-runs", () => ({ recordCronRun: vi.fn() }));
vi.mock("@/lib/held-comms", () => ({ recordHeld: vi.fn(async () => 0) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn() }));
vi.mock("@/lib/email", async () => ({
  sendEmail: vi.fn(async () => ({ success: true, messageId: "m" })),
  tenantBookingUrl: (slug: string) => `https://${slug}.test/book`,
}));
vi.mock("@/lib/ai-messages", () => ({
  draftReminderEmailTemplate: vi.fn(async () => ""),
  draftSmsReminderTemplate: vi.fn(async () => ""),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { sendSms } = await import("@/lib/sms");
const { GET } = await import("./route");

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const car = (id: string, over: object) => ({
  id,
  registration: id,
  is_demo: false,
  mot_expiry: null,
  service_due: null,
  tax_due_date: null,
  "customer.preferred_location_id": "l_1",
  customer: { id: `c_${id}`, full_name: "Sam", email: `${id}@example.test`, phone: null },
  ...over,
});

async function run(vehicles: object[], reminded: string[] = [], bookings: object[] = []) {
  const db = createTableFake({
    locations: [
      {
        id: "l_1",
        slug: "acme-north",
        name: "North",
        address: null,
        live_at: "2020-01-01T00:00:00Z",
        first_run_cap: null,
        organization: { id: "o_1", slug: "acme", name: "Acme", phone: null, ai_brief: null },
      },
    ],
    scheduled_tasks: [],
    vehicles: vehicles as Record<string, unknown>[],
    bookings: bookings as Record<string, unknown>[],
    reminders: reminded.map((id) => ({ vehicle_id: id, type: "mot", channel: "email", status: "sent", sent_at: new Date().toISOString() })),
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  const res = await GET(new Request("https://x.test/api/cron/reminders") as never);
  expect(res.status).toBe(200);
  return vi.mocked(sendEmail).mock.calls.map(([m]) => m);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("reminders cron", () => {
  // Issue #745: it stopped at the first 100 cars, reminded already or not.
  it("gets past the cars it has already reminded", async () => {
    const cars = Array.from({ length: 1100 }, (_, i) => car(`car${i}`, { mot_expiry: day(10) }));
    const sent = await run(cars, cars.slice(0, 1098).map((c) => c.id));
    expect(sent.map((m) => m.to)).toEqual(["car1098@example.test", "car1099@example.test"]);
  });

  // Issue #752
  it("sends a service reminder for a car with no MOT date, and none for dates in the past", async () => {
    const sent = await run([
      car("new", { service_due: day(7) }),
      car("lapsed", { mot_expiry: day(-40), service_due: day(7) }),
      car("old", { mot_expiry: day(-40), service_due: day(-3) }),
    ]);
    expect(sent.map((m) => m.subject.split(" due")[0])).toEqual(["Service reminder — new", "Service reminder — lapsed"]);
  });

  // Issue #742
  it("links to the garage's web address, not the branch's", async () => {
    const [mail] = await run([car("a", { mot_expiry: day(5) })]);
    expect(mail.cta).toMatchObject({ url: "https://acme.test/book" });
  });

  // Issue #808
  describe("a customer who prefers texts", () => {
    const sam = { id: "c", full_name: "Sam", email: "a@example.test", phone: "07700900000", preferred_channel: "sms" };
    const cars = [car("a", { mot_expiry: day(5), tax_due_date: day(5), customer: sam })];

    it("gets one text for everything due, and no email", async () => {
      vi.mocked(sendSms).mockResolvedValue({ success: true, messageSid: "s" } as never);
      expect(await run(cars)).toEqual([]);
      expect(sendSms).toHaveBeenCalledTimes(1);
    });

    it("gets the email instead when the text fails", async () => {
      vi.mocked(sendSms).mockResolvedValue({ success: false, error: "no" } as never);
      expect(await run(cars)).toHaveLength(1);
    });

    it("gets nothing more once a reminder went out another way", async () => {
      await run([car("a", { mot_expiry: day(5), customer: sam })], ["a"]);
      expect(sendSms).not.toHaveBeenCalled();
    });
  });

  // Issue #820
  describe("a car that's booked in", () => {
    const due = car("AB12 CDE", { mot_expiry: day(10), service_due: day(20) });
    const booked = (over: object) => ({ vehicle_id: "AB12 CDE", status: "scheduled", scheduled_at: `${day(3)}T10:00:00Z`, type: "x", service: null, ...over });

    it("gets no reminder for the work it's booked for", async () => {
      expect(await run([due], [], [booked({ service: { name: "MOT and full service", category: "mot" } })])).toEqual([]);
    });

    it("is offered the rest while it's in, with no button to book again", async () => {
      const [mail, ...others] = await run([due], [], [booked({ type: "MOT Test" })]);
      expect(others).toEqual([]);
      expect(mail.subject).toBe("Service due soon — AB12 CDE");
      expect(mail.text).toContain("Shall we do the service while it's here?");
      expect(mail.cta).toBeUndefined();
    });

    it.each([
      ["cancelled", { status: "cancelled", type: "MOT Test" }],
      ["missed days ago", { scheduled_at: `${day(-5)}T10:00:00Z`, type: "MOT Test" }],
      ["left open for a month", { status: "in_progress", scheduled_at: `${day(-30)}T10:00:00Z`, type: "MOT Test" }],
    ])("is reminded when the booking was %s", async (_label, over) => {
      const [mail] = await run([due], [], [booked(over)]);
      expect(mail.subject).toBe("MOT and service due soon — AB12 CDE");
    });
  });

  it("sends one message for all of a customer's cars, and remembers each reminder in it", async () => {
    const sam = { id: "c", full_name: "Sam", email: "a@example.test", phone: null };
    const cars = [car("A1", { mot_expiry: day(5), customer: sam }), car("B2", { service_due: day(6), tax_due_date: day(7), customer: sam })];
    const [mail, ...others] = await run(cars);
    expect(others).toEqual([]);
    expect(mail.text).toMatch(/MOT for A1[\s\S]*Service for B2[\s\S]*Road tax for B2/);
    vi.clearAllMocks();
    const [left] = await run(cars, ["A1"]);
    expect(left.text).not.toContain("A1");
  });
});
