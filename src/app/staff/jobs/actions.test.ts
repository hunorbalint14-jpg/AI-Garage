import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn() }));
const applyStockDelta = vi.fn();
vi.mock("@/lib/stock", () => ({ applyStockDelta }));
vi.mock("@/lib/review-links", () => ({ enqueueReviewRequest: vi.fn() }));
vi.mock("@/lib/ai-labour", () => ({ estimateLabourTime: vi.fn() }));
const fetchGarageLabourTime = vi.fn();
vi.mock("@/lib/labour-history", async (orig) => ({ ...(await orig<object>()), fetchGarageLabourTime }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { estimateLabourTime } = await import("@/lib/ai-labour");
const { createAdminClient } = await import("@/lib/supabase/admin");
const {
  addJobItem,
  removeJobItem,
  updateJobItem,
  suggestLabourTime,
  updateJob,
  completeJob,
  reopenJob,
  sendReviewRequest,
  deleteJob,
  clockIn,
  switchClock,
} = await import("./actions");

beforeEach(() => vi.clearAllMocks());

describe.each([
  ["addJobItem", () => addJobItem("j_1", new FormData())],
  ["removeJobItem", () => removeJobItem("j_1", "i_1")],
  ["updateJobItem", () => updateJobItem("j_1", "i_1", 1, 10)],
  ["updateJob", () => updateJob("j_1", new FormData())],
  ["completeJob", () => completeJob("j_1")],
  ["reopenJob", () => reopenJob("j_1")],
  ["deleteJob", () => deleteJob("j_1")],
])("%s denies without bookings perm", (_name, run) => {
  it("returns Permission denied", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ bookings: false }));
    expect(await run()).toEqual({ error: "Permission denied." });
  });
});

describe("suggestLabourTime", () => {
  it("still gives the garage's own time when the AI has none", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
    vi.mocked(createAdminClient).mockReturnValue(createTableFake({}).admin as never);
    vi.mocked(estimateLabourTime).mockRejectedValue(new Error("down"));
    fetchGarageLabourTime.mockResolvedValueOnce({ hours: 1.5 });
    expect(await suggestLabourTime("Front brake pads")).toMatchObject({ garage: { hours: 1.5 }, ai: null });
    fetchGarageLabourTime.mockResolvedValueOnce(null);
    expect(await suggestLabourTime("Front brake pads")).toHaveProperty("error");
  });
});

describe("clocking on to a labour line", () => {
  const setup = async () => {
    const ctx = mockStaffContext({ orgRole: "owner" });
    vi.mocked(requireStaffContext).mockResolvedValue(ctx);
    const db = createTableFake({
      jobs: [{ id: "j_1", location_id: ctx.location.id }],
      job_items: [
        { id: "service", job_id: "j_1", type: "labour" },
        { id: "mot", job_id: "j_1", type: "labour" },
        { id: "oil", job_id: "j_1", type: "part" },
        { id: "elsewhere", job_id: "j_2", type: "labour" },
      ],
      job_time_entries: [],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    return db.tables;
  };

  it("refuses a part, or a line on another job", async () => {
    const tables = await setup();
    expect(await clockIn("j_1", "oil")).toHaveProperty("error");
    expect(await clockIn("j_1", "elsewhere")).toHaveProperty("error");
    expect(tables.job_time_entries).toEqual([]);
  });

  it("switches in one go, and keeps the clock running if the line has gone", async () => {
    const tables = await setup();
    expect(await clockIn("j_1", "service")).toEqual({ success: true });
    const first = tables.job_time_entries[0];
    first.ended_at = null; // the database's default
    expect(await switchClock(first.id as string, "elsewhere")).toHaveProperty("error");
    expect(first).toMatchObject({ status: "running", job_item_id: "service" });

    expect(await switchClock(first.id as string, "mot")).toEqual({ success: true });
    expect(tables.job_time_entries).toMatchObject([
      { status: "completed", job_item_id: "service" },
      { status: "running", job_item_id: "mot" },
    ]);
  });
});

describe("updateJobItem", () => {
  it("forgets where the hours came from once they change", async () => {
    const ctx = mockStaffContext({ orgRole: "owner" });
    vi.mocked(requireStaffContext).mockResolvedValue(ctx);
    const db = createTableFake({
      jobs: [{ id: "j_1", location_id: ctx.location.id, status: "open" }],
      job_items: [{ id: "i_1", job_id: "j_1", quantity: 2, unit_price: 50, labour_source: "garage" }],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    await updateJobItem("j_1", "i_1", 2, 60);
    expect(db.tables.job_items[0]).toMatchObject({ unit_price: 60, labour_source: "garage" });
    await updateJobItem("j_1", "i_1", 3, 60);
    expect(db.tables.job_items[0]).toMatchObject({ quantity: 3, labour_source: null });
  });
});

describe("adding a service whose price includes VAT", () => {
  it.each([
    [true, { unit_price: 100, vat_rate: 20 }],
    [false, { unit_price: 120, vat_rate: 0 }],
  ])("VAT registered %s: the invoice comes to the advertised price", async (vat_registered, line) => {
    const ctx = mockStaffContext({ orgRole: "owner" });
    vi.mocked(requireStaffContext).mockResolvedValue(ctx);
    const db = createTableFake({
      organizations: [{ id: ctx.organization.id, vat_registered }],
      jobs: [{ id: "j_1", location_id: ctx.location.id, status: "open" }],
      services: [{ id: "s_1", location_id: ctx.location.id, price: 120, vat_included: true, vat_treatment: "standard" }],
      job_items: [],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const fd = new FormData();
    for (const [k, v] of Object.entries({ description: "Service", type: "labour", unitPrice: "120", serviceId: "s_1" })) fd.set(k, v);
    expect(await addJobItem("j_1", fd)).toHaveProperty("success", true);
    expect(db.tables.job_items).toMatchObject([line]);
  });
});

describe("completing and reopening", () => {
  it("moves the stock once, however often it's clicked", async () => {
    const ctx = mockStaffContext({ orgRole: "owner" });
    vi.mocked(requireStaffContext).mockResolvedValue(ctx);
    const job = { id: "j_1", location_id: ctx.location.id, status: "open", booking_id: null, customer_id: null };
    const db = createTableFake({ jobs: [job], job_items: [{ job_id: "j_1", product_id: "p_1", quantity: 2, type: "part" }] });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);

    expect((await Promise.all([completeJob("j_1"), completeJob("j_1")])).filter((r) => "success" in r)).toHaveLength(1);
    expect((await Promise.all([reopenJob("j_1"), reopenJob("j_1")])).filter((r) => "success" in r)).toHaveLength(1);
    expect(await reopenJob("j_1")).toEqual({ error: "This job is already open." });
    expect(applyStockDelta.mock.calls.map((c) => (c[1] as { delta: number }).delta)).toEqual([-2, 2]);
  });
});

describe("completeJob", () => {
  it("keeps the notes typed but not saved yet", async () => {
    const ctx = mockStaffContext({ orgRole: "owner" });
    vi.mocked(requireStaffContext).mockResolvedValue(ctx);
    const db = createTableFake({ jobs: [{ id: "j_1", location_id: ctx.location.id, status: "open", notes: null }] });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    const typed = new FormData();
    typed.set("notes", " Rear tyre worn ");
    await completeJob("j_1", typed);
    expect(db.tables.jobs[0]).toMatchObject({ status: "complete", notes: "Rear tyre worn" });
  });
});

describe("sendReviewRequest", () => {
  it("denies without reminders perm", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ reminders: false }));
    expect(await sendReviewRequest("j_1")).toEqual({ error: "Permission denied." });
  });
});
