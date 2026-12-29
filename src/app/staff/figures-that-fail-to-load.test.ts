import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn(async () => mockStaffContext()) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { default: RevenuePage } = await import("./revenue/page");
const { default: BookingsPage } = await import("./bookings/page");
const { default: InvoicesPage } = await import("./invoices/page");
const { default: QuotesPage } = await import("./quotes/page");
const { default: ReportsPage } = await import("./reports/page");
const { default: RemindersPage } = await import("./reminders/page");

type Result = { data: unknown; error: { message: string } | null };

/** Every query on a table (or rpc) answers with its result, whatever filters it's given. */
function answer(results: Record<string, Result>) {
  const query = (name: string): unknown =>
    new Proxy({}, {
      get: (_t, key) =>
        key === "then"
          ? (ok: (r: Result) => unknown) => Promise.resolve(results[name] ?? { data: [], error: null }).then(ok)
          : () => query(name),
    });
  vi.mocked(createAdminClient).mockReturnValue({ from: query, rpc: query } as never);
}

const revenue = () => RevenuePage({ searchParams: Promise.resolve({}) });
const stats = { data: { monthly_revenue: [] }, error: null };
const broken = { data: null, error: { message: "timeout" } };

beforeEach(() => vi.clearAllMocks());

describe("figures that fail to load", () => {
  it.each(["revenue_stats_org", "invoices", "jobs"])("Revenue shows the error page, not zeros, when %s fails", async (name) => {
    answer({ revenue_stats_org: stats });
    await expect(revenue()).resolves.toBeTruthy();
    answer({ revenue_stats_org: stats, [name]: broken });
    await expect(revenue()).rejects.toThrow("timeout");
  });

  it.each(["revenue_stats_org", "invoices"])("Invoices shows the error page, not an empty list, when %s fails", async (name) => {
    const page = () => InvoicesPage({ searchParams: Promise.resolve({}) });
    answer({ revenue_stats_org: stats });
    await expect(page()).resolves.toBeTruthy();
    answer({ revenue_stats_org: stats, [name]: broken });
    await expect(page()).rejects.toThrow("timeout");
  });

  it.each([
    ["quotes", {}],
    ["quotes", { q: "brakes" }],
    ["customers", { q: "brakes" }],
    ["vehicles", { q: "brakes" }],
  ])("Quotes shows the error page, not an empty list, when %s fails (%o)", async (name, params) => {
    const page = () => QuotesPage({ searchParams: Promise.resolve(params) });
    answer({});
    await expect(page()).resolves.toBeTruthy();
    answer({ [name]: broken });
    await expect(page()).rejects.toThrow("timeout");
  });

  it.each(["invoices", "takings", "job_time_entries", "locations", "review_requests", "location_special_hours", "organizations"])(
    "Reports shows the error page, not zeros, when %s fails",
    async (name) => {
      const page = () => ReportsPage({ searchParams: Promise.resolve({}) });
      answer({});
      await expect(page()).resolves.toBeTruthy();
      answer({ [name]: broken });
      await expect(page()).rejects.toThrow("timeout");
    },
  );

  it.each(["vehicles", "reminders"])("Reminders shows the error page, not an empty queue, when %s fails", async (name) => {
    answer({ [name]: broken });
    await expect(RemindersPage()).rejects.toThrow("timeout");
  });

  it.each(["day", "week", "month", "list"])("Bookings shows the error page, not a free day, in the %s view", async (view) => {
    const page = () => BookingsPage({ searchParams: Promise.resolve({ view }) });
    answer({});
    await expect(page()).resolves.toBeTruthy();
    answer({ bookings: broken });
    await expect(page()).rejects.toThrow("timeout");
  });
});

it("Reminders lists the longest overdue first, whether that's the MOT or the service", async () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const car = (id: string, mot: number | null, service: number | null) => ({
    id,
    registration: id,
    mot_expiry: mot === null ? null : day(mot),
    service_due: service === null ? null : day(service),
    customer: { id: `c-${id}` },
    reminders: [],
  });
  answer({ vehicles: { data: [car("soon", 20, null), car("mot", -10, null), car("service", null, -90)], error: null } });
  const page = await RemindersPage();
  expect(page.props.queue.map((v: { registration: string }) => v.registration)).toEqual(["service", "mot", "soon"]);
});
