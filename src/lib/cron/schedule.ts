import { ukDateTime, ukInstant } from "@/lib/business-hours";

export type Frequency = "daily" | "weekly";

// The next time a UK clock shows `hour`:00 (on `dayOfWeek`, for weekly tasks).
export function computeNextRunAt(
  frequency: Frequency,
  hour: number,
  dayOfWeek: number | null,
  from: Date = new Date(),
): Date {
  const day = new Date(`${ukDateTime(from).slice(0, 10)}T12:00:00Z`);
  for (;; day.setUTCDate(day.getUTCDate() + 1)) {
    if (frequency === "weekly" && day.getUTCDay() !== (dayOfWeek ?? 1)) continue;
    const next = ukInstant(`${day.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00`);
    if (next > from) return next;
  }
}

export function formatSchedule(frequency: Frequency, hour: number, dayOfWeek: number | null): string {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const hh = `${String(hour).padStart(2, "0")}:00`;
  if (frequency === "daily") return `Daily at ${hh}`;
  return `Weekly on ${days[dayOfWeek ?? 1]} at ${hh}`;
}

// What the tick reads. Here so a database test can run it: a refused query
// would stop every garage's messages.
export const DUE_TASK_COLUMNS =
  "id, location_id, task_type, frequency, hour, day_of_week, next_run_at, location:locations!inner(organization:organizations!organization_id!inner(id, tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end))";
