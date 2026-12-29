import { expect, it } from "vitest";
import { ensureDefaultTasksEverywhere } from "@/lib/automation-defaults";
import { createTableFake } from "@/test/helpers/table-fake";

type Admin = Parameters<typeof ensureDefaultTasksEverywhere>[0];
const TYPES = [
  "booking_confirmations", "deferred_followups", "invoice_dunning", "mot_reminders", "review_requests",
  "service_reminders", "tax_reminders", "tyre_care", "weekly_digest",
];
const tasks = (types: string[]) => types.map((task_type) => ({ task_type }));

it("sets up a branch nobody has opened Automations for, and leaves complete branches alone", async () => {
  const db = createTableFake({
    locations: [
      { id: "new", scheduled_tasks: [] },
      { id: "older", scheduled_tasks: tasks(TYPES.filter((t) => t !== "tyre_care")) },
      { id: "complete", scheduled_tasks: tasks(TYPES) },
    ],
  });
  await ensureDefaultTasksEverywhere(db.admin as unknown as Admin);

  const written = db.writes.map((w) => w.values as { location_id: string; task_type: string; next_run_at: string }[]);
  expect(written.map((rows) => rows[0].location_id)).toEqual(["new", "older"]);
  expect(written[0].map((r) => r.task_type).sort()).toEqual(TYPES);
  // Nothing goes out the moment a branch is set up: each task waits for its usual hour.
  for (const row of written.flat()) expect(new Date(row.next_run_at).getTime()).toBeGreaterThan(Date.now());
});

it("reports a refused write", async () => {
  const db = createTableFake({ locations: [{ id: "new", scheduled_tasks: [] }] }, { failOn: "scheduled_tasks" });
  await expect(ensureDefaultTasksEverywhere(db.admin as unknown as Admin)).rejects.toThrow("scheduled_tasks failed");
});
