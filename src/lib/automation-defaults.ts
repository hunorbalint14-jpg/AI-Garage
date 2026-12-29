import type { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/all-rows";
import { computeNextRunAt, type Frequency } from "@/lib/cron/schedule";
import type { TaskType } from "@/app/staff/automations/actions";

// Seed a branch's default scheduled_tasks rows (missing ones only).
//
// Deliberately NOT a "use server" module. It used to be exported from the
// automations actions file, which made it a server action anyone could call
// with any locationId, unauthenticated, seeding reminder / dunning / review
// automations for a tenant that never configured them (AI Scan alert #23).
// Its callers are the hourly job, for every branch, and the automations page,
// with the signed-in staff member's own branch.

type Admin = ReturnType<typeof createAdminClient>;

const ALL_TYPES: TaskType[] = ["mot_reminders", "service_reminders", "tax_reminders", "invoice_dunning", "review_requests", "booking_confirmations", "deferred_followups", "tyre_care", "weekly_digest"];

export async function ensureDefaultTasks(admin: Admin, locationId: string) {
  const defaults: Record<TaskType, { settings: object; frequency: Frequency; hour: number; day_of_week: number | null }> = {
    mot_reminders:     { settings: { remind_days_before: 30, channels: ["email", "sms", "whatsapp"] }, frequency: "daily",  hour: 9, day_of_week: null },
    service_reminders: { settings: { remind_days_before: 30, channels: ["email", "sms", "whatsapp"] }, frequency: "daily",  hour: 9, day_of_week: null },
    tax_reminders:     { settings: { remind_days_before: 30, channels: ["email", "sms"] },             frequency: "daily",  hour: 9, day_of_week: null },
    invoice_dunning:   { settings: { cadence_days: [1, 7, 14], channels: ["email"] },                  frequency: "daily",  hour: 9, day_of_week: null },
    review_requests:   { settings: { channels: ["email", "sms"] },                                       frequency: "daily",  hour: 9, day_of_week: null },
    booking_confirmations: { settings: { hours_before: 24, channels: ["email", "sms", "whatsapp"] },    frequency: "daily",  hour: 9, day_of_week: null },
    deferred_followups: { settings: { channels: ["email", "sms"] },                                      frequency: "daily",  hour: 10, day_of_week: null },
    // Evaluation only — it fills the staff review queue overnight, nothing is sent.
    tyre_care:         { settings: {},                                                                    frequency: "daily",  hour: 6,  day_of_week: null },
    weekly_digest:     { settings: { window_days: 30 },                                                 frequency: "weekly", hour: 8, day_of_week: 1 },
  };
  return admin.from("scheduled_tasks").upsert(
    ALL_TYPES.map((t) => {
      const d = defaults[t];
      return {
        location_id: locationId,
        task_type: t,
        settings: d.settings,
        frequency: d.frequency,
        hour: d.hour,
        day_of_week: d.day_of_week,
        next_run_at: computeNextRunAt(d.frequency, d.hour, d.day_of_week).toISOString(),
      };
    }),
    { onConflict: "location_id,task_type", ignoreDuplicates: true },
  );
}

// A branch gets its tasks here, not when someone first opens the automations
// page: without them nothing is sent, or counted as waiting on Go live. Also
// adds a new task type to the branches that existed before it.
export async function ensureDefaultTasksEverywhere(admin: Admin) {
  const branches = await allRows<{ id: string; scheduled_tasks: unknown[] }>((from, to) =>
    admin.from("locations").select("id, scheduled_tasks(task_type)").order("id").range(from, to),
  );
  for (const { id, scheduled_tasks } of branches) {
    if (scheduled_tasks.length >= ALL_TYPES.length) continue;
    const { error } = await ensureDefaultTasks(admin, id);
    if (error) throw new Error(error.message);
  }
}
