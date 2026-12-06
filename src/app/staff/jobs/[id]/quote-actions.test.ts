import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/quote-links", () => ({
  generateQuoteToken: vi.fn(() => "tok"),
  generateQuoteSlug: vi.fn(() => "q-abc"),
  hashQuoteToken: vi.fn(() => "h"),
  tenantQuoteUrl: vi.fn(() => "https://test/q"),
}));
vi.mock("@/lib/quote-storage", () => ({
  QUOTE_VIDEO_MAX_BYTES: 1_000_000,
  isAllowedVideoMime: vi.fn(() => true),
  createUploadUrl: vi.fn(),
  videoObjectExists: vi.fn(),
  videoPath: vi.fn(() => "path"),
  removeVideoObject: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { prepareQuoteUpload, createQuote, sendQuoteWithToken, cancelQuote } = await import("./quote-actions");

beforeEach(() => vi.clearAllMocks());

describe("prepareQuoteUpload / createQuote (draft perm)", () => {
  it("prepareQuoteUpload denies without quotes_draft", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: false }));
    expect(await prepareQuoteUpload("j_1", "video/mp4", 1000, "mp4")).toEqual({ error: "Permission denied." });
  });

  it("createQuote denies without quotes_draft", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: false }));
    const res = await createQuote({
      jobId: "j", quoteId: "q", videoPath: "p", videoMime: "video/mp4", videoSizeBytes: 1, items: [],
    });
    expect(res).toEqual({ error: "Permission denied." });
  });
});

// AI Scan alert #59: a non-draft quote goes out pending with a live customer
// link, so creating one needs the send permission, not just drafting.
describe("createQuote (non-draft needs quotes_send)", () => {
  const item = { description: "Pads", type: "part" as const, quantity: 1, unit_price: 40 };
  const fake = () => {
    const db = createTableFake({ jobs: [{ id: "j_1", location_id: "l_test", status: "open" }] });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    return db;
  };

  it("refuses to send a quote for a drafter without quotes_send", async () => {
    const db = fake();
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: true }));
    expect(await createQuote({ jobId: "j_1", items: [item] })).toEqual({ error: "Permission denied." });
    expect(db.writes).toEqual([]);
  });

  it("still lets that drafter save a draft", async () => {
    const db = fake();
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: true }));
    const res = await createQuote({ jobId: "j_1", items: [item], asDraft: true });
    expect(res).not.toHaveProperty("error");
    expect(db.writes).toContainEqual(
      expect.objectContaining({ table: "quotes", op: "insert", values: expect.objectContaining({ status: "draft" }) }),
    );
  });
});

// AI Scan alert #57: linked product / eVHC finding ids come from the client.
describe("createQuote (line links must be this branch's and job's own)", () => {
  const fake = () => {
    const db = createTableFake({
      jobs: [{ id: "j_1", location_id: "l_test", status: "open" }],
      products: [
        { id: "p_own", location_id: "l_test" },
        { id: "p_foreign", location_id: "l_other" },
      ],
      inspections: [
        { id: "insp_1", job_id: "j_1", location_id: "l_test" },
        { id: "insp_2", job_id: "j_2", location_id: "l_test" },
      ],
      inspection_items: [
        { id: "ii_own", inspection_id: "insp_1" },
        { id: "ii_other_job", inspection_id: "insp_2" },
      ],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: true }));
    return db;
  };
  const line = (refs: Record<string, string>) => ({
    description: "Pads", type: "part" as const, quantity: 1, unit_price: 40, ...refs,
  });

  it("refuses a product from another branch's catalogue", async () => {
    const db = fake();
    const res = await createQuote({ jobId: "j_1", asDraft: true, items: [line({ product_id: "p_foreign" })] });
    expect(res).toEqual({ error: expect.stringMatching(/isn't in this branch's catalogue/) });
    expect(db.writes).toEqual([]);
  });

  it("refuses a finding from another job's inspection", async () => {
    const db = fake();
    const res = await createQuote({ jobId: "j_1", asDraft: true, items: [line({ inspection_item_id: "ii_other_job" })] });
    expect(res).toEqual({ error: expect.stringMatching(/belongs to another job/) });
    expect(db.writes).toEqual([]);
  });

  it("accepts the branch's own product and the job's own finding", async () => {
    const db = fake();
    const res = await createQuote({
      jobId: "j_1", asDraft: true, items: [line({ product_id: "p_own", inspection_item_id: "ii_own" })],
    });
    expect(res).not.toHaveProperty("error");
    expect(db.writes).toContainEqual(expect.objectContaining({ table: "quotes", op: "insert" }));
  });
});

describe("sendQuoteWithToken / cancelQuote (send perm)", () => {
  it("sendQuoteWithToken denies without quotes_send", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: false }));
    expect(await sendQuoteWithToken("q", "tok")).toEqual({ error: "Permission denied." });
  });

  it("cancelQuote denies without quotes_send", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: false }));
    expect(await cancelQuote("q")).toEqual({ error: "Permission denied." });
  });
});
