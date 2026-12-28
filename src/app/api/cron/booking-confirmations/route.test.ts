import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/cron/auth", () => ({ isCronAuthorized: () => true }));
vi.mock("@/lib/platform/cron-runs", () => ({ recordCronRun: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async () => ({ success: true, messageId: "m" })),
  tenantPortalUrl: () => "https://x/dashboard",
}));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn(async () => ({ success: true, messageSid: "s" })) }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn(async () => ({ success: true, messageSid: "w" })) }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { sendSms } = await import("@/lib/sms");
const { sendWhatsApp } = await import("@/lib/whatsapp");
const { NextRequest } = await import("next/server");
const { GET } = await import("./route");

async function sentTo(preferred_channel: string | null) {
  const db = createTableFake({
    locations: [{ id: "l_1", slug: "n", name: "North", address: null, live_at: "2020-01-01T00:00:00Z", organization: { name: "Acme", slug: "acme" } }],
    scheduled_tasks: [],
    bookings: [
      {
        id: "b_1", location_id: "l_1", status: "scheduled", confirmation_sent_at: null, type: "mot",
        scheduled_at: new Date(Date.now() + 5 * 3_600_000).toISOString(),
        customer: { id: "c_1", full_name: "Sam", email: "sam@example.test", phone: "07700900000", preferred_channel },
      },
    ],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  await GET(new NextRequest("https://x.test/api/cron/booking-confirmations?location_id=l_1"));
  return [sendEmail, sendSms, sendWhatsApp].map((send) => vi.mocked(send).mock.calls.length);
}

beforeEach(() => vi.clearAllMocks());

// Issue #808
describe("booking reminders", () => {
  it("go out on every channel when the customer has no preference", async () => {
    expect(await sentTo(null)).toEqual([1, 1, 1]);
  });
  it("go out once, on the customer's channel", async () => {
    expect(await sentTo("sms")).toEqual([0, 1, 0]);
  });
});
