import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

// The tick used to fan out to request.url's origin — Vercel Cron's protected
// *.vercel.app host — and follow the Deployment Protection redirect to a 200
// login page, so no child route ever ran. These pin the dispatch origin and
// that a failed daily pass shows up in the tick's own run record.

const dispatchCron = vi.fn();
vi.mock("@/lib/cron/dispatch", async () => {
  const actual = await vi.importActual<typeof import("@/lib/cron/dispatch")>("@/lib/cron/dispatch");
  return { ...actual, dispatchCron: (...a: unknown[]) => dispatchCron(...a) };
});
const recordCronRun = vi.fn();
vi.mock("@/lib/platform/cron-runs", () => ({ recordCronRun: (...a: unknown[]) => recordCronRun(...a) }));
vi.mock("@/lib/platform/uptime-maintenance", () => ({ runUptimeMaintenance: vi.fn(async () => {}) }));
vi.mock("@/lib/finance/reconcile", () => ({ reconcileFinanceApplications: vi.fn(async () => {}) }));
const ensureDefaultTasksEverywhere = vi.fn();
vi.mock("@/lib/automation-defaults", () => ({ ensureDefaultTasksEverywhere: () => ensureDefaultTasksEverywhere() }));

const PRO = { organization: { tenant_plan: "pro", tenant_subscription_status: "active" } };
const STARTER = { organization: { tenant_plan: "starter" } };
const dueTasks: { data: unknown[] | null; error?: { message: string } } = { data: [] };
const updates: Record<string, unknown>[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.or = async () => dueTasks;
      chain.update = (values: object) => ({ eq: async (_: string, id: string) => (updates.push({ id, ...values }), { error: null }) });
      return chain;
    },
  }),
}));

import { GET } from "./route";

const SECRET = "test-cron-secret";
function tickRequest(url = "https://garage-abc123-team.vercel.app/api/cron/tick"): NextRequest {
  return { url, headers: new Headers({ authorization: `Bearer ${SECRET}` }) } as unknown as NextRequest;
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "ai-garage.co.uk");
  vi.stubEnv("CRON_BASE_URL", "");
  dispatchCron.mockReset();
  recordCronRun.mockReset();
  ensureDefaultTasksEverywhere.mockReset();
  dueTasks.data = [];
  delete dueTasks.error;
  updates.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("cron/tick dispatch", () => {
  it("dispatches per-branch tasks to the public root domain, not the invocation host", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T14:00:00Z"));
    dueTasks.data = [
      { id: "t1", location_id: "loc-1", task_type: "mot_reminders", frequency: "daily", hour: 9, day_of_week: null, next_run_at: null, location: PRO },
    ];
    dispatchCron.mockResolvedValue({ ok: true, status: 200 });

    await GET(tickRequest());

    expect(dispatchCron).toHaveBeenCalledTimes(1);
    const [url, secret] = dispatchCron.mock.calls[0];
    expect(url).toBe("https://ai-garage.co.uk/api/cron/reminders?location_id=loc-1&task_type=mot_reminders");
    expect(secret).toBe(SECRET);
  });

  // Issue #820: two requests meant two messages to one customer.
  it("sends a branch's reminder tasks in one request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T14:00:04Z"));
    const task = (id: string, location_id: string, task_type: string) => ({ id, location_id, task_type, frequency: "daily", hour: 9, day_of_week: null, next_run_at: null, location: PRO });
    dueTasks.data = [
      task("t1", "loc-1", "mot_reminders"),
      task("t2", "loc-1", "service_reminders"),
      task("t3", "loc-1", "invoice_dunning"),
      task("t4", "loc-2", "mot_reminders"),
    ];
    dispatchCron.mockResolvedValue({ ok: true, status: 200 });
    await GET(tickRequest());
    expect(dispatchCron.mock.calls.map(([url]) => new URL(url).searchParams.get("task_type"))).toEqual([
      "mot_reminders,service_reminders",
      "invoice_dunning",
      "mot_reminders",
    ]);
  });

  it("sends a garage's weekly digest once for all its branches", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-28T08:00:04Z"));
    const task = (id: string, location_id: string, orgId: string) => ({ id, location_id, task_type: "weekly_digest", frequency: "weekly", hour: 8, day_of_week: 1, next_run_at: null, location: { organization: { ...STARTER.organization, id: orgId } } });
    dueTasks.data = [task("t1", "loc-1", "o-1"), task("t2", "loc-2", "o-1"), task("t3", "loc-3", "o-2")];
    dispatchCron.mockResolvedValue({ ok: true, status: 200 });
    await GET(tickRequest());
    expect(dispatchCron.mock.calls.map(([url]) => new URL(url).search)).toEqual([
      "?location_id=loc-1%2Cloc-2&task_type=weekly_digest",
      "?location_id=loc-3&task_type=weekly_digest",
    ]);
    expect(updates.map((u) => u.id).sort()).toEqual(["t1", "t2", "t3"]);
  });

  it("sends only the booking message and staff tasks for a garage on Starter", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T14:00:04Z"));
    const types = [
      "mot_reminders", "service_reminders", "tax_reminders", "invoice_dunning", "review_requests", "deferred_followups",
      "booking_confirmations", "tyre_care", "weekly_digest",
    ];
    dueTasks.data = types.map((task_type) => ({ id: task_type, location_id: "loc-1", task_type, frequency: "daily", hour: 9, day_of_week: null, next_run_at: null, location: STARTER }));
    dispatchCron.mockResolvedValue({ ok: true, status: 200 });
    await GET(tickRequest());
    const sent = dispatchCron.mock.calls.map(([url]) => new URL(url).searchParams.get("task_type"));
    expect(sent).toEqual(["booking_confirmations", "tyre_care", "weekly_digest"]);
    // The rest move on without a "last run", so an upgrade starts at the usual hour.
    expect(updates).toHaveLength(types.length);
    expect(updates.filter((u) => u.last_run_at).map((u) => u.id).sort()).toEqual([...sent].sort());
  });

  // A branch only got its tasks when someone opened the Automations page.
  it("sets up missing tasks, and still sends what is due if that fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T14:00:04Z"));
    dueTasks.data = [
      { id: "t1", location_id: "loc-1", task_type: "mot_reminders", frequency: "daily", hour: 9, day_of_week: null, next_run_at: null, location: PRO },
    ];
    dispatchCron.mockResolvedValue({ ok: true, status: 200 });
    ensureDefaultTasksEverywhere.mockRejectedValue(new Error("boom"));
    await GET(tickRequest());
    expect(dispatchCron).toHaveBeenCalledTimes(1);
    const [, , ok, , detail] = recordCronRun.mock.calls[0];
    expect(ok).toBe(false);
    expect(detail).toContain("default tasks: boom");
  });

  it("records a failed tick when the due tasks can't be read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T14:00:04Z"));
    Object.assign(dueTasks, { data: null, error: { message: "boom" } });
    await GET(tickRequest());
    expect(recordCronRun.mock.calls[0][2]).toBe(false);
  });

  it("runs the five daily passes at 09:00 UTC and records a failed pass as a failed tick", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T09:00:04Z"));
    dispatchCron.mockImplementation(async (url: string) =>
      url.endsWith("/api/cron/traffic-rollup")
        ? { ok: false, status: 302, error: "redirected (HTTP 302 → https://vercel.com/sso-api)" }
        : { ok: true, status: 200 },
    );

    const res = await GET(tickRequest());
    const body = await res.json();

    expect(dispatchCron.mock.calls.map((c) => c[0])).toEqual([
      "https://ai-garage.co.uk/api/cron/activation",
      "https://ai-garage.co.uk/api/cron/overage-reconcile",
      "https://ai-garage.co.uk/api/cron/traffic-rollup",
      "https://ai-garage.co.uk/api/cron/accounting-backfill",
      "https://ai-garage.co.uk/api/cron/trial-ending",
      "https://ai-garage.co.uk/api/cron/service-plans",
    ]);
    expect(body).toMatchObject({ passes: 5, failed: 1 });
    const [, job, ok, , detail] = recordCronRun.mock.calls[0];
    expect(job).toBe("cron/tick");
    expect(ok).toBe(false);
    expect(detail).toContain("failed 1");
    expect(detail).toContain("/api/cron/traffic-rollup: redirected");
  });

  it("tries a failed task again next hour, and gives up after three hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T14:00:00Z"));
    const task = (id: string, next_run_at: string | null) => ({
      id, location_id: id, task_type: "mot_reminders", frequency: "daily", hour: 9, day_of_week: null, next_run_at, location: PRO,
    });
    dueTasks.data = [task("fresh", "2026-09-29T14:00:00Z"), task("new", null), task("old", "2026-09-29T11:00:00Z")];
    dispatchCron.mockResolvedValue({ ok: false, status: 500, error: "HTTP 500" });

    await GET(tickRequest());

    const byId = new Map(updates.map(({ id, ...rest }) => [id, rest]));
    expect(byId.get("fresh")).toEqual({ next_run_at: "2026-09-29T14:00:00Z" });
    expect(byId.get("new")).toEqual({ next_run_at: "2026-09-29T14:00:00.000Z" });
    expect(byId.get("old")).toEqual({ next_run_at: expect.stringMatching(/^2026-09-30/) });
  });

  it("never sends the cron secret to the request's host when no origin is configured", async () => {
    // CodeQL alert #51: the request host used to be the fallback origin.
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T09:00:04Z"));
    dueTasks.data = [
      { id: "t1", location_id: "loc-1", task_type: "mot_reminders", frequency: "daily", hour: 9, day_of_week: null, next_run_at: null, location: PRO },
    ];

    await GET(tickRequest("https://attacker.example/api/cron/tick"));

    expect(dispatchCron).not.toHaveBeenCalled();
    const [, , ok, , detail] = recordCronRun.mock.calls[0];
    expect(ok).toBe(false);
    expect(detail).toContain("no public origin");
  });

  it("doesn't run the daily passes outside 09:00 UTC", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T10:00:04Z"));
    await GET(tickRequest());
    expect(dispatchCron).not.toHaveBeenCalled();
  });
});
