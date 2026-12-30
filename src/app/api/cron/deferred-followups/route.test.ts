import { expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/cron/auth", () => ({ isCronAuthorized: () => true }));
vi.mock("@/lib/platform/cron-runs", () => ({ recordCronRun: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: async () => true }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/ai-profile", () => ({ getOrgAiBrief: async () => null }));
vi.mock("@/lib/ai-deferred", () => ({ draftDeferredFollowup: async () => ({ email: "Hello", sms: "Hello" }) }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn(async () => ({ success: true })) }));
vi.mock("@/lib/email", async (original) => ({
  ...(await original<typeof import("@/lib/email")>()),
  sendEmail: vi.fn(async () => ({ success: true, messageId: "m" })),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { sendSms } = await import("@/lib/sms");
const { NextRequest } = await import("next/server");
const { GET } = await import("./route");

it("only messages customers who agreed, on the channel they agreed to, with an opt-out link", async () => {
  const work = (id: string, email: boolean, sms: boolean) => ({
    id, location_id: "l_1", status: "open", customer_id: id, vehicle_id: null, inspection_item_id: null, description: "Brake pads", price: 90, rag: "red",
    followup_count: 0, last_followup_at: null, created_at: new Date(Date.now() - 20 * 86_400_000).toISOString(),
    customer: { id, full_name: "Sam", email: `${id}@example.test`, phone: `+44${id}`, marketing_email_consent: email, marketing_sms_consent: sms },
    vehicle: null,
  });
  const db = createTableFake({
    locations: [{ id: "l_1", slug: "n", name: "North", address: null, live_at: "2020-01-01T00:00:00Z", organization: { id: "o_1", slug: "acme", name: "Acme", deferred_followup_days: null } }],
    scheduled_tasks: [{ location_id: "l_1", task_type: "deferred_followups", enabled: true, settings: null }],
    deferred_work: [work("none", false, false), work("mail", true, false), work("text", false, true)],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  await GET(new NextRequest("https://x.test/api/cron/deferred-followups?location_id=l_1"));

  const emails = vi.mocked(sendEmail).mock.calls.map(([m]) => m);
  expect(emails.map((m) => m.to)).toEqual(["mail@example.test"]);
  expect(emails[0].unsubscribe?.pageUrl).toContain("/unsubscribe?u=");
  const texts = vi.mocked(sendSms).mock.calls.map(([m]) => m);
  expect(texts.map((m) => m.to)).toEqual(["+44text"]);
  expect(texts[0].body).toContain("Opt out: ");
});
