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

async function run(vehicles: object[], reminded: string[] = []) {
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
    expect(sent.map((m) => m.subject.split(" due")[0])).toEqual(["SERVICE reminder — new", "SERVICE reminder — lapsed"]);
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

    it("gets one text per reminder, and no email", async () => {
      vi.mocked(sendSms).mockResolvedValue({ success: true, messageSid: "s" } as never);
      expect(await run(cars)).toEqual([]);
      expect(sendSms).toHaveBeenCalledTimes(2);
    });

    it("gets the email instead when the text fails", async () => {
      vi.mocked(sendSms).mockResolvedValue({ success: false, error: "no" } as never);
      expect(await run(cars)).toHaveLength(2);
    });

    it("gets nothing more once a reminder went out another way", async () => {
      await run([car("a", { mot_expiry: day(5), customer: sam })], ["a"]);
      expect(sendSms).not.toHaveBeenCalled();
    });
  });
});
