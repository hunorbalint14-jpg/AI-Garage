import { isCronAuthorized } from "@/lib/cron/auth";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { computeNextRunAt, DUE_TASK_COLUMNS, type Frequency } from "@/lib/cron/schedule";
import { runUptimeMaintenance } from "@/lib/platform/uptime-maintenance";
import { reconcileFinanceApplications } from "@/lib/finance/reconcile";
import { recordCronRun } from "@/lib/platform/cron-runs";
import { cronBaseUrl, dispatchCron, type DispatchResult } from "@/lib/cron/dispatch";
import { taskRunsOnPlan, type OrgBilling } from "@/lib/tenant-plans";
import { ensureDefaultTasksEverywhere } from "@/lib/automation-defaults";

export const runtime = "nodejs";
export const maxDuration = 60;

// Runs hourly via Vercel Cron. Finds scheduled_tasks where next_run_at <= now,
// dispatches each to the appropriate cron route with location_id + task_type
// filters, then advances next_run_at to the next occurrence. A task the garage's
// plan doesn't include is only advanced, so it picks up again on an upgrade.
// Also gives new branches their default tasks.

type TaskRow = {
  id: string;
  location_id: string;
  task_type: string;
  frequency: Frequency;
  hour: number;
  day_of_week: number | null;
  next_run_at: string | null;
  location: { organization: OrgBilling & { id: string } };
};

const TASK_ROUTE: Record<string, string> = {
  mot_reminders: "/api/cron/reminders",
  service_reminders: "/api/cron/reminders",
  tax_reminders: "/api/cron/reminders",
  weekly_digest: "/api/cron/digest",
  invoice_dunning: "/api/cron/dunning",
  review_requests: "/api/cron/review-requests",
  booking_confirmations: "/api/cron/booking-confirmations",
  deferred_followups: "/api/cron/deferred-followups",
  tyre_care: "/api/cron/tyre-care",
};

// Tasks dispatched in parallel. Serial dispatch meant every due task's child
// route ran inside tick's own 60s budget back-to-back — a handful of slow
// locations blew the budget and the remaining tasks never advanced
// next_run_at. Kept modest: each child route does its own AI drafting and
// provider sends.
const DISPATCH_CONCURRENCY = 4;

// A failed task is tried again on the next ticks for this long after it was due,
// then waits for its next normal run so messages don't go out late at night.
const RETRY_MS = 3 * 60 * 60 * 1000;

// Minimal worker pool: run fn over items with at most `limit` in flight.
// fn must not throw — the per-task body catches and records its own failures.
async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i]);
      }
    }),
  );
}

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (!isCronAuthorized(authHeader)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const __t0 = Date.now();
  const now = new Date();
  const nowIso = now.toISOString();

  const { data: due, error: dueError } = await admin
    .from("scheduled_tasks")
    .select(DUE_TASK_COLUMNS)
    .eq("enabled", true)
    .or(`next_run_at.lte.${nowIso},next_run_at.is.null`);

  const tasks = (due ?? []) as unknown as TaskRow[];

  // NOT request.url's origin: Vercel Cron invokes the tick on the *.vercel.app
  // deployment URL, which Deployment Protection guards, and the request host
  // must never decide where CRON_SECRET is sent — see lib/cron/dispatch.
  const origin = cronBaseUrl();
  const secret = process.env.CRON_SECRET!;
  const dispatch = (pathAndQuery: string): Promise<DispatchResult> =>
    origin
      ? dispatchCron(`${origin}${pathAndQuery}`, secret)
      : Promise.resolve({ ok: false, status: 0, error: "no public origin (set NEXT_PUBLIC_ROOT_DOMAIN or CRON_BASE_URL)" });

  const results = { ran: 0, failed: 0, passes: 0, errors: [] as string[] };
  try {
    await ensureDefaultTasksEverywhere(admin);
  } catch (e) {
    results.failed++;
    results.errors.push(`default tasks: ${(e as Error).message}`);
  }
  if (dueError) {
    results.failed++;
    results.errors.push(`due tasks: ${dueError.message}`);
  }

  // MOT, service and road tax reminders due at the same time go in one request,
  // so a customer with more than one gets one message. The weekly digest covers
  // all of a garage's branches due at that time, so its owner gets one email.
  const groups = Map.groupBy(
    tasks.filter((t) => TASK_ROUTE[t.task_type]),
    (t) => `${TASK_ROUTE[t.task_type]}|${t.task_type === "weekly_digest" ? t.location.organization.id : t.location_id}`,
  );
  await mapPool([...groups.values()], DISPATCH_CONCURRENCY, async (group) => {
    const [{ task_type, location }] = group;
    const location_id = [...new Set(group.map((t) => t.location_id))].join(",");
    // Every task in a group shares a route, so the plan allows all or none.
    const runs = taskRunsOnPlan(task_type, location.organization, now);
    let failed = false;
    if (runs) {
      const taskTypes = [...new Set(group.map((t) => t.task_type))].join(",");
      const params = new URLSearchParams({ location_id, task_type: taskTypes });
      const r = await dispatch(`${TASK_ROUTE[task_type]}?${params}`);
      if (r.ok) {
        results.ran++;
      } else {
        failed = true;
        results.failed++;
        results.errors.push(`${taskTypes} @ ${location_id}: ${r.error}`);
      }
    }

    for (const task of group) {
      if (failed) {
        const dueAt = task.next_run_at ?? nowIso;
        if (now.getTime() - Date.parse(dueAt) < RETRY_MS) {
          await admin.from("scheduled_tasks").update({ next_run_at: dueAt }).eq("id", task.id);
          continue;
        }
      }
      const nextRunAt = computeNextRunAt(task.frequency, task.hour, task.day_of_week, now);
      await admin
        .from("scheduled_tasks")
        .update({ ...(runs && !failed && { last_run_at: nowIso }), next_run_at: nextRunAt.toISOString() })
        .eq("id", task.id);
    }
  });

  // Hourly maintenance for the reliability store (rollup + raw-sample retention).
  await runUptimeMaintenance(admin);

  // Finance status safety net — Bumper has no webhook, so poll open
  // applications whose customers never returned from the hosted checkout.
  try {
    await reconcileFinanceApplications(admin);
  } catch (e) {
    console.error("[cron/tick] finance reconcile failed", e);
  }

  // Daily platform-level passes on the 09:00 tick — both routes are
  // idempotent, so a double fire is safe and a missed hour runs next day.
  // A failed pass counts as a failed dispatch — it used to be logged only, so
  // the tick's own run history said "failed 0" while every pass was dead.
  if (now.getUTCHours() === 9) {
    for (const path of ["/api/cron/activation", "/api/cron/overage-reconcile", "/api/cron/traffic-rollup", "/api/cron/accounting-backfill", "/api/cron/trial-ending", "/api/cron/service-plans"]) {
      const r = await dispatch(path);
      if (r.ok) {
        results.passes++;
      } else {
        results.failed++;
        results.errors.push(`${path}: ${r.error}`);
      }
    }
  }

  const detail =
    `ran ${results.ran}, failed ${results.failed}` +
    (results.passes ? `, passes ${results.passes}` : "") +
    (results.errors.length ? ` — ${results.errors[0]}`.slice(0, 200) : "");
  await recordCronRun(admin, "cron/tick", results.failed === 0, Date.now() - __t0, detail);

  console.log("[cron/tick]", results);
  return NextResponse.json({ success: true, ...results, tasks_checked: tasks.length });
}
