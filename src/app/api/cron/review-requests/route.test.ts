import { expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/cron/auth", () => ({ isCronAuthorized: () => true }));
vi.mock("@/lib/platform/cron-runs", () => ({ recordCronRun: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ success: true, messageId: "m" })) }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { NextRequest } = await import("next/server");
const { GET } = await import("./route");

it("asks about recent visits only, however long the queue was left", async () => {
  const queued = (id: string, daysAgo: number) => ({
    id, location_id: "l_1", customer_id: id, status: "queued",
    created_at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
    customer: { full_name: "Sam", email: `${id}@example.test`, phone: null },
  });
  const db = createTableFake({
    locations: [{ id: "l_1", slug: "n", name: "North", address: null, live_at: "2020-01-01T00:00:00Z", organization: { id: "o_1", name: "Acme", slug: "acme" } }],
    scheduled_tasks: [],
    review_requests: [queued("new", 2), queued("old", 90)],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  await GET(new NextRequest("https://x.test/api/cron/review-requests?location_id=l_1"));
  expect(vi.mocked(sendEmail).mock.calls.map(([m]) => m.to)).toEqual(["new@example.test"]);
});

it("asks a customer with two finished jobs once", async () => {
  vi.mocked(sendEmail).mockClear();
  const queued = (id: string) => ({
    id, location_id: "l_1", customer_id: "c_1", status: "queued", created_at: new Date().toISOString(),
    customer: { full_name: "Sam", email: "sam@example.test", phone: null },
  });
  const db = createTableFake({
    locations: [{ id: "l_1", slug: "n", name: "North", address: null, live_at: "2020-01-01T00:00:00Z", organization: { id: "o_1", name: "Acme", slug: "acme" } }],
    scheduled_tasks: [],
    review_requests: [queued("a"), queued("b")],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  await GET(new NextRequest("https://x.test/api/cron/review-requests?location_id=l_1"));
  expect(sendEmail).toHaveBeenCalledTimes(1);
  expect(db.tables.review_requests.map((r) => r.status)).toEqual(["sent", "suppressed"]);
});

it.each(["locations", "scheduled_tasks", "review_requests"])("fails instead of reporting success when %s can't be read", async (failOn) => {
  const db = createTableFake({ locations: [{ id: "l_1", live_at: "2020-01-01T00:00:00Z" }] }, { failOn });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  await expect(GET(new NextRequest("https://x.test/api/cron/review-requests?location_id=l_1"))).rejects.toThrow("failed");
});
