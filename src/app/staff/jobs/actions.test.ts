import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn() }));
vi.mock("@/lib/ai-labour", () => ({ estimateLabourTime: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const {
  addJobItem,
  removeJobItem,
  updateJobItem,
  updateJob,
  completeJob,
  reopenJob,
  sendReviewRequest,
  deleteJob,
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

describe("sendReviewRequest", () => {
  it("denies without reminders perm", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ reminders: false }));
    expect(await sendReviewRequest("j_1")).toEqual({ error: "Permission denied." });
  });
});
