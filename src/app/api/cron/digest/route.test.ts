import { expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/cron/auth", () => ({ isCronAuthorized: () => true }));
vi.mock("@/lib/platform/cron-runs", () => ({ recordCronRun: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/margin-data", () => ({ orgLabourCostRate: vi.fn(), fetchPeriodMargin: vi.fn(async () => ({ jobs: 0 })) }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => ({ success: true, messageId: "m" })) }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { NextRequest } = await import("next/server");
const { GET } = await import("./route");

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

it("sends one email for all branches: late cars first, long gone cars left out", async () => {
  const organization = { id: "o_1", name: "Acme", logo_url: null };
  const car = (registration: string, location_id: string, mot_expiry: string | null, service_due: string | null = null, full_name = "Sam") => ({
    id: registration, registration, location_id, mot_expiry, service_due, make: "Ford", model: "Focus", year: 2015, customer: { full_name, email: null },
  });
  const db = createTableFake(
    {
      locations: [{ id: "l_1", name: "North", organization }, { id: "l_2", name: "South", organization }],
      scheduled_tasks: [],
      staff_notification_prefs: [],
      org_users: [{ organization_id: "o_1", user_id: "u_1" }],
      vehicles: [
        car("SOON", "l_1", day(10)),
        car("LATE", "l_2", day(-20), null, "Sam <Fleet> & Co"),
        car("GONE", "l_1", day(-400)),
        car("SERVICEONLY", "l_1", null, day(-3)),
      ],
    },
    { users: [{ id: "u_1", email: "owner@example.test" }] },
  );
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  await GET(new NextRequest("https://x.test/api/cron/digest?location_id=l_1,l_2"));

  expect(sendEmail).toHaveBeenCalledTimes(1);
  const { subject, html } = vi.mocked(sendEmail).mock.calls[0][0] as { subject: string; html: string };
  expect(subject).toBe("Acme — MOTs and services: 2 late, 1 due in the next 30 days");
  expect([...html.matchAll(/monospace[^>]*>(\w+)</g)].map((m) => m[1])).toEqual(["LATE", "SERVICEONLY", "SOON"]);
  expect(html).toContain("20d late");
  expect(html).toContain("South");
  expect(html).toContain("Sam &lt;Fleet&gt; &amp; Co");
});
