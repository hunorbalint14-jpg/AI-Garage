import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/cron/schedule", () => ({ computeNextRunAt: vi.fn(() => new Date()) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { requireStaffContext } = await import("@/lib/staff-context");
const { updateSchedule, toggleTask, updateTaskSettings, runTaskNow } = await import("./actions");

beforeEach(() => vi.clearAllMocks());

describe.each([
  ["updateSchedule", () => updateSchedule("t_1", "daily", 9, null)],
  ["toggleTask", () => toggleTask("t_1", true)],
  ["updateTaskSettings", () => updateTaskSettings("t_1", { window_days: 30 })],
  ["runTaskNow", () => runTaskNow("mot_reminders")],
])("%s denies without automations perm", (_name, run) => {
  it("returns Permission denied", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ automations: false }));
    expect(await run()).toEqual({ error: "Permission denied." });
  });
});

describe("on the free plan", () => {
  const starter = mockStaffContext();
  starter.tenantBilling = { ...starter.tenantBilling, tenant_plan: "starter" };

  it("still lets a garage switch its messages off", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(starter);
    const db = createTableFake({ scheduled_tasks: [{ id: "t_1", location_id: starter.location.id, enabled: true }] });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await toggleTask("t_1", false)).toEqual({ success: true });
    expect(db.tables.scheduled_tasks[0]).toMatchObject({ enabled: false });
    expect(await updateSchedule("t_1", "daily", 9, null)).toHaveProperty("error");
  });
});
