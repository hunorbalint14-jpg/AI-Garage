import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/deferred-work", () => ({ bankInspectionFindings: vi.fn() }));
vi.mock("@/lib/pre-purchase-server", () => ({ isPrePurchaseJob: vi.fn(), loadVehicleFacts: vi.fn().mockResolvedValue({ mot: null, outstandingRecall: null }) }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn().mockResolvedValue({ success: true }) }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { isPrePurchaseJob } = await import("@/lib/pre-purchase-server");
const { sendEmail } = await import("@/lib/email");
const { startInspection, sweepRemainingGreen, sendInspectionReport, completeInspection } = await import("./actions");

const ctx = mockStaffContext({ orgRole: "owner" });

function fixture(over: { verdict?: string | null; reason?: string | null; fuel?: string | null; jobId?: string } = {}) {
  const db = createTableFake({
    locations: [{ id: ctx.location.id, address: "1 High St" }],
    jobs: [
      {
        id: "j_1",
        location_id: ctx.location.id,
        vehicle_id: "v_1",
        customer: { full_name: "Bea Buyer", email: "bea@example.test", phone: null },
        vehicle: { registration: "AB19CDE", make: "Ford", model: "Focus", fuel_type: over.fuel ?? null },
      },
    ],
    inspections: [
      { id: "i_1", location_id: ctx.location.id, job_id: over.jobId ?? "j_other", status: "complete", pre_purchase: true, verdict: over.verdict ?? null, quote_id: null },
    ],
    inspection_items: [
      { id: "a", inspection_id: "i_1", rag: "green", not_checked_reason: null },
      { id: "b", inspection_id: "i_1", rag: "not_checked", not_checked_reason: over.reason ?? null },
    ],
    inspection_templates: [
      { id: "t_health", organization_id: ctx.organization.id, active: true, pre_purchase: false, items: [{ id: "h", section: "Brakes", label: "Pads", sort_order: 1 }] },
      {
        id: "t_buyer",
        organization_id: ctx.organization.id,
        active: true,
        pre_purchase: true,
        items: ["Engine", "Electric & hybrid", "Brakes"].map((section, i) => ({ id: `b${i}`, section, label: section, sort_order: i })),
      },
    ],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  return db;
}

const sections = (db: ReturnType<typeof fixture>) =>
  (db.writes.find((w) => w.table === "inspection_items" && w.op === "insert")?.values as { section: string }[]).map((r) => r.section);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(ctx);
});

describe("starting an inspection", () => {
  it.each([
    [null, ["Engine", "Electric & hybrid", "Brakes"]],
    ["PETROL", ["Engine", "Brakes"]],
    ["ELECTRICITY", ["Electric & hybrid", "Brakes"]],
    ["HYBRID ELECTRIC", ["Engine", "Electric & hybrid", "Brakes"]],
  ])("a buyer's car with fuel %s gets the right sections", async (fuel, expected) => {
    vi.mocked(isPrePurchaseJob).mockResolvedValue(true);
    const db = fixture({ fuel });
    expect(await startInspection("j_1")).toHaveProperty("success", true);
    expect(sections(db)).toEqual(expected);
  });

  it("an ordinary health check keeps its own checklist", async () => {
    vi.mocked(isPrePurchaseJob).mockResolvedValue(false);
    const db = fixture({ fuel: "PETROL" });
    await startInspection("j_1");
    expect(sections(db)).toEqual(["Brakes"]);
    expect(db.writes.find((w) => w.table === "inspections")?.values).toMatchObject({ pre_purchase: false, vehicle_facts: null });
  });
});

describe("a buyer's report", () => {
  it("can't be waved through or finished with an unexplained gap", async () => {
    const db = fixture({ verdict: "negotiate" });
    expect(await sweepRemainingGreen("i_1")).toHaveProperty("error");
    expect(await completeInspection("i_1")).toEqual({ error: expect.stringMatching(/^1 item still needs a mark/) });
    expect(db.writes).toEqual([]);
  });
});

describe("sending a buyer's report", () => {
  const send = (over: Parameters<typeof fixture>[0]) => {
    fixture({ ...over, jobId: "j_1" });
    return sendInspectionReport("i_1");
  };

  it("needs a reason for every unchecked item and an overall result", async () => {
    expect(await send({ verdict: "negotiate" })).toEqual({ error: expect.stringMatching(/^1 item still needs a mark/) });
    expect(await send({ reason: "Not fitted" })).toEqual({ error: expect.stringMatching(/overall result/) });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("tells the buyer the result", async () => {
    expect(await send({ reason: "Not fitted", verdict: "negotiate" })).toMatchObject({ success: true, channels: ["email"] });
    const mail = vi.mocked(sendEmail).mock.calls[0][0];
    expect(mail.subject).toMatch(/^Pre-purchase inspection of AB19CDE/);
    expect(mail.text).toContain("Problems to negotiate on");
    expect(mail.text).toContain("1 High St");
  });
});
