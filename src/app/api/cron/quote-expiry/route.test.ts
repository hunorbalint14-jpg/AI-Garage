import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/cron/auth", () => ({ isCronAuthorized: () => true }));
vi.mock("@/lib/platform/cron-runs", () => ({ recordCronRun: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/encryption", () => ({ decrypt: (s: string) => s, encrypt: (s: string) => s }));
vi.mock("@/lib/quote-reminders", async (original) => ({
  ...(await original<typeof import("@/lib/quote-reminders")>()),
  dispatchQuoteReminder: vi.fn(async () => ({ channels: ["email"] })),
}));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { recordCronRun } = await import("@/lib/platform/cron-runs");
const { dispatchQuoteReminder } = await import("@/lib/quote-reminders");
const { NextRequest } = await import("next/server");
const { GET } = await import("./route");

const run = () => GET(new NextRequest("https://x.test/api/cron/quote-expiry"));
const quote = (id: string, reminder_count: number) => ({
  id, quote_type: "standalone", status: "pending", organization_id: "o_1", slug: id, title: "Brakes", total: 90,
  sent_at: "2026-07-06T22:00:00Z", expires_at: "2026-08-30T00:00:00Z", last_reminder_at: null, reminder_count,
  sent_channels: ["email"], link_token_encrypted: "t", customer: { id: "c_1", full_name: "Sam", email: "sam@example.test", phone: null },
  location: { id: "l_1", slug: "n", name: "North", address: null, live_at: "2020-01-01T00:00:00Z" },
  organization: { slug: "acme", name: "Acme", quote_reminders_enabled: true, quote_reminder_days: [3, 7], quote_reminder_max: 2 },
});

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("reminds in the daytime only, on UK time", async () => {
  const db = createTableFake({ quotes: [quote("q_1", 0)] });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  // British Summer Time: 22:00, then 07:30, then 08:00.
  for (const [at, sent] of [["2026-07-10T21:00:00Z", 0], ["2026-07-11T06:30:00Z", 0], ["2026-07-11T07:00:00Z", 1]] as const) {
    vi.setSystemTime(new Date(at));
    await run();
    expect(dispatchQuoteReminder).toHaveBeenCalledTimes(sent);
  }
});

it("reaches a new quote behind more than 1,000 that need nothing", async () => {
  vi.setSystemTime(new Date("2026-07-10T12:00:00Z"));
  const db = createTableFake({ quotes: [...Array.from({ length: 1100 }, (_, i) => quote(`done_${i}`, 2)), quote("q_1", 0)] });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  await run();
  expect(dispatchQuoteReminder).toHaveBeenCalledTimes(1);
});

it("records a failed run when quotes can't be read", async () => {
  vi.setSystemTime(new Date("2026-07-10T12:00:00Z"));
  vi.mocked(createAdminClient).mockReturnValue(createTableFake({}, { failOn: "quotes" }).admin as never);
  expect((await run()).status).toBe(500);
  expect(vi.mocked(recordCronRun).mock.calls[0][2]).toBe(false);
});
