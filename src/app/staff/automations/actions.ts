"use server";

import { revalidatePath } from "next/cache";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { computeNextRunAt, type Frequency } from "@/lib/cron/schedule";
import { entitledTo, UPGRADE_MESSAGE } from "@/lib/tenant-plans";
import { logAudit } from "@/lib/audit";
import { runResult } from "@/lib/cron/run-result";
import { cronBaseUrl, dispatchCron } from "@/lib/cron/dispatch";

export type TaskType = "mot_reminders" | "service_reminders" | "tax_reminders" | "weekly_digest" | "invoice_dunning" | "review_requests" | "booking_confirmations" | "deferred_followups" | "tyre_care";

export type TaskSettings =
  | { remind_days_before: number; channels: string[] }
  | { window_days: number }
  | { cadence_days: number[]; channels: string[] }
  | { hours_before: number; channels: string[] }
  | { channels: string[] }
  | Record<string, never>;

const RUN_FAILED = "That didn't finish, so some messages may not have gone out. Try again in a few minutes.";

type ActionResult = { error: string } | { success: true };

// ensureDefaultTasks lives in lib/automation-defaults: every export here is a
// public server action (AI Scan alert #23).

export async function updateSchedule(
  taskId: string,
  frequency: Frequency,
  hour: number,
  dayOfWeek: number | null,
): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "automations")) {
    return { error: "Permission denied." };
  }
  if (!entitledTo(ctx.tenantBilling, "automations")) {
    return { error: UPGRADE_MESSAGE.automations };
  }
  if (hour < 0 || hour > 23) return { error: "Hour must be 0–23." };
  if (frequency === "weekly" && (dayOfWeek === null || dayOfWeek < 0 || dayOfWeek > 6)) {
    return { error: "Day of week required for weekly tasks." };
  }

  const nextRunAt = computeNextRunAt(frequency, hour, dayOfWeek).toISOString();
  const admin = createAdminClient();
  const { error } = await admin
    .from("scheduled_tasks")
    .update({ frequency, hour, day_of_week: frequency === "weekly" ? dayOfWeek : null, next_run_at: nextRunAt })
    .eq("id", taskId)
    .eq("location_id", ctx.location.id);
  if (error) return { error: error.message };
  revalidatePath("/staff/automations");
  return { success: true };
}

// Open to every plan: some messages go out on every plan, so every garage must
// be able to stop them. Schedules, channels and "Run now" need Pro.
export async function toggleTask(taskId: string, enabled: boolean): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "automations")) {
    return { error: "Permission denied." };
  }
  const admin = createAdminClient();
  const { error } = await admin
    .from("scheduled_tasks")
    .update({ enabled })
    .eq("id", taskId)
    .eq("location_id", ctx.location.id);
  if (error) return { error: error.message };
  revalidatePath("/staff/automations");
  return { success: true };
}

export async function updateTaskSettings(taskId: string, settings: TaskSettings): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "automations")) {
    return { error: "Permission denied." };
  }
  if (!entitledTo(ctx.tenantBilling, "automations")) {
    return { error: UPGRADE_MESSAGE.automations };
  }
  const admin = createAdminClient();
  const { error } = await admin
    .from("scheduled_tasks")
    .update({ settings })
    .eq("id", taskId)
    .eq("location_id", ctx.location.id);
  if (error) return { error: error.message };
  revalidatePath("/staff/automations");
  return { success: true };
}

// Stage offsets for the deferred-work sequence — ORG-level (the same
// cadence across branches), stored on organizations.deferred_followup_days.
export async function updateDeferredFollowupDays(days: number[]): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "automations")) return { error: "Permission denied." };
  if (!entitledTo(ctx.tenantBilling, "automations")) return { error: UPGRADE_MESSAGE.automations };

  const clean = [...new Set(days.filter((d) => Number.isInteger(d) && d >= 1 && d <= 365))].sort((a, b) => a - b);
  if (clean.length === 0 || clean.length > 3) return { error: "Between one and three offsets, each 1–365 days." };

  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({ deferred_followup_days: clean })
    .eq("id", ctx.organization.id);
  if (error) return { error: error.message };
  revalidatePath("/staff/automations");
  return { success: true };
}

// Tyre-care service intervals — ORG-level like the deferred cadence: one
// garage, one policy. The EV/hybrid multiplier is applied on top in code.
export async function updateTyreThresholds(rotationMiles: number, balanceMiles: number): Promise<ActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "automations")) return { error: "Permission denied." };
  if (!entitledTo(ctx.tenantBilling, "automations")) return { error: UPGRADE_MESSAGE.automations };

  if (!Number.isInteger(rotationMiles) || rotationMiles < 1000 || rotationMiles > 30000) {
    return { error: "Rotation interval must be 1,000–30,000 miles." };
  }
  if (!Number.isInteger(balanceMiles) || balanceMiles < 1000 || balanceMiles > 50000) {
    return { error: "Balancing interval must be 1,000–50,000 miles." };
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({ tyre_rotation_miles: rotationMiles, tyre_balance_miles: balanceMiles })
    .eq("id", ctx.organization.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "tyre_care.thresholds_update",
    entityType: "organization",
    entityId: ctx.organization.id,
    metadata: { rotation_miles: rotationMiles, balance_miles: balanceMiles },
  });
  revalidatePath("/staff/automations");
  return { success: true };
}

export async function runTaskNow(taskType: TaskType): Promise<{ error: string } | { success: true; message: string }> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "automations")) {
    return { error: "Permission denied." };
  }
  if (!entitledTo(ctx.tenantBilling, "automations")) {
    return { error: UPGRADE_MESSAGE.automations };
  }
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("[automations] CRON_SECRET not configured");
    return { error: RUN_FAILED };
  }

  // The cron secret goes with this request, so the destination must come from
  // configuration, never from request headers (Host / X-Forwarded-Proto),
  // which would let a caller point it at their own server (AI Scan alert
  // #46). Same origin + dispatch rules as /api/cron/tick.
  const baseUrl = cronBaseUrl() ?? "http://localhost:3000";

  const pathMap: Record<TaskType, string> = {
    mot_reminders:     "/api/cron/reminders",
    service_reminders: "/api/cron/reminders",
    tax_reminders:     "/api/cron/reminders",
    invoice_dunning:   "/api/cron/dunning",
    review_requests:   "/api/cron/review-requests",
    booking_confirmations: "/api/cron/booking-confirmations",
    deferred_followups: "/api/cron/deferred-followups",
    tyre_care:         "/api/cron/tyre-care",
    weekly_digest:     "/api/cron/digest",
  };

  const dispatched = await dispatchCron(
    `${baseUrl}${pathMap[taskType]}?location_id=${ctx.location.id}&task_type=${taskType}`,
    secret,
  );
  if (!dispatched.ok) {
    console.error("[automations] run now failed:", taskType, dispatched.error);
    return { error: RUN_FAILED };
  }

  const admin = createAdminClient();
  await admin
    .from("scheduled_tasks")
    .update({ last_run_at: new Date().toISOString() })
    .eq("location_id", ctx.location.id)
    .eq("task_type", taskType);

  revalidatePath("/staff/automations");
  return { success: true, message: runResult(taskType, dispatched.body ?? null) };
}
