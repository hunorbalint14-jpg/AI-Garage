import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { FeatureGateBanner } from "@/components/staff/feature-gate-banner";
import { entitledTo, taskRunsOnPlan } from "@/lib/tenant-plans";
import { isPrelive } from "@/lib/prelive";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { type TaskType } from "./actions";
import { ensureDefaultTasks } from "@/lib/automation-defaults";
import { TaskCard } from "./task-card";

export const metadata = { title: "Automations" };

export const dynamic = "force-dynamic";

type ScheduledTask = {
  id: string;
  task_type: TaskType;
  enabled: boolean;
  settings: Record<string, unknown>;
  last_run_at: string | null;
  frequency: "daily" | "weekly";
  hour: number;
  day_of_week: number | null;
  next_run_at: string | null;
};

const TASK_ORDER: TaskType[] = ["mot_reminders", "service_reminders", "tax_reminders", "booking_confirmations", "invoice_dunning", "review_requests", "deferred_followups", "tyre_care", "weekly_digest"];

// Tasks whose output is for staff, not a message to a customer. Tyre care
// only fills a review queue — sending is a separate staff decision.
const STAFF_TASKS = new Set<TaskType>(["weekly_digest", "tyre_care"]);

export default async function AutomationsPage() {
  const ctx = await requireStaffContext();
  const admin = createAdminClient();
  const canEdit = ctx.orgRole === "owner" || ctx.orgRole === "admin";

  const canConfigure = entitledTo(ctx.tenantBilling, "automations");

  await ensureDefaultTasks(admin, ctx.location.id);

  const [{ data, error }, { data: orgRow }, tyreCareEnabled] = await Promise.all([
    admin
      .from("scheduled_tasks")
      .select("id, task_type, enabled, settings, last_run_at, frequency, hour, day_of_week, next_run_at")
      .eq("location_id", ctx.location.id)
      .order("created_at", { ascending: true }),
    admin
      .from("organizations")
      .select("deferred_followup_days, tyre_rotation_miles, tyre_balance_miles")
      .eq("id", ctx.organization.id)
      .maybeSingle(),
    isFeatureEnabled("tyre_care"),
  ]);
  const org = orgRow as {
    deferred_followup_days: number[] | null;
    tyre_rotation_miles: number | null;
    tyre_balance_miles: number | null;
  } | null;
  const followupDays = org?.deferred_followup_days ?? null;
  const tyreThresholds = {
    rotationMiles: org?.tyre_rotation_miles ?? 6000,
    balanceMiles: org?.tyre_balance_miles ?? 12000,
  };

  const tasks = (data ?? []) as ScheduledTask[];
  // Hidden until the tyre-care rollout reaches this account: a toggle that
  // does nothing (the cron no-ops while the flag is off) only confuses.
  const visibleOrder = TASK_ORDER.filter((t) => t !== "tyre_care" || tyreCareEnabled);
  const sorted = visibleOrder.map((t) => tasks.find((r) => r.task_type === t)).filter(Boolean) as ScheduledTask[];

  const customerTasks = sorted.filter((t) => !STAFF_TASKS.has(t.task_type));
  const staffTasks = sorted.filter((t) => STAFF_TASKS.has(t.task_type));

  return (
    <div className="flex flex-col gap-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold">Automations</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Messages and checks that run by themselves.
        </p>
      </div>

      {!canConfigure && (
        <FeatureGateBanner message="On your plan, customers get the booking confirmation the day before their visit. The other customer messages, and changing times and channels, need Pro." />
      )}

      {/* Prelive (#585) overrides every toggle below — say so here rather than
          letting an owner switch things on and wonder why nothing sends. */}
      {isPrelive(ctx.activeLocation) && (
        <div className="rounded-lg border border-ws-blue-border bg-ws-blue-bg px-4 py-3">
          <p className="text-sm font-medium text-ws-blue">{ctx.activeLocation.name} isn&apos;t live yet</p>
          <p className="mt-1 text-sm text-ws-text-2">
            Everything under <strong>Customer communications</strong> is held until this branch goes live, whatever
            its toggle says — MOT, service and tax reminders, booking confirmations, invoice chasers, feedback
            requests, deferred-work follow-ups and quote reminders. Your settings here are kept and take effect the
            moment you go live.
          </p>
          <p className="mt-1 text-sm text-ws-text-2">
            The weekly digest still reaches owners and admins, and anything you send by hand — a quote, an invoice, a
            campaign — goes out normally.{" "}
            <Link href="/staff/go-live" className="underline">
              See what&apos;s waiting and go live
            </Link>
            .
          </p>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-ws-red">Failed to load: {error.message}</p>}

      <section className="flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
          Customer communications
        </h2>
        {customerTasks.map((t) => (
          <TaskCard
            key={t.id}
            task={t}
            canEdit={canEdit}
            canConfigure={canConfigure}
            needsPro={!taskRunsOnPlan(t.task_type, ctx.tenantBilling)}
            followupDays={t.task_type === "deferred_followups" ? followupDays : undefined}
          />
        ))}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
          Internal / staff reports
        </h2>
        {staffTasks.map((t) => (
          <TaskCard
            key={t.id}
            task={t}
            canEdit={canEdit}
            canConfigure={canConfigure}
            tyreThresholds={t.task_type === "tyre_care" ? tyreThresholds : undefined}
          />
        ))}
      </section>
    </div>
  );
}
