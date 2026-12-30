import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/quote-links", () => ({
  generateQuoteToken: vi.fn(() => "tok"),
  generateQuoteSlug: vi.fn(() => "q-abc"),
  generateStandaloneQuoteSlug: vi.fn(() => "sq-abc"),
  hashQuoteToken: vi.fn(() => "h"),
  tenantQuoteUrl: vi.fn(() => "https://test/q"),
}));
vi.mock("@/lib/quote-storage", () => ({
  QUOTE_VIDEO_MAX_BYTES: 1_000_000,
  isAllowedVideoMime: vi.fn(() => true),
  createUploadUrl: vi.fn(),
  videoObjectExists: vi.fn(),
  standaloneVideoPath: vi.fn(() => "path"),
  removeVideoObject: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/encryption", () => ({ encrypt: vi.fn((v: string) => `enc:${v}`), decrypt: vi.fn((v: string) => v) }));
vi.mock("@/lib/quote-reminders", () => ({
  dispatchQuoteReminder: vi.fn(async () => ({ channels: [] })),
  encryptLinkToken: vi.fn((v: string) => `enc:${v}`),
}));
vi.mock("../bookings/actions", () => ({ createBooking: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const {
  prepareStandaloneQuoteUpload,
  createStandaloneQuote,
  sendStandaloneQuoteDraft,
  sendFreshStandaloneQuote,
  updateQuoteDraft,
  cancelStandaloneQuote,
  reviseQuote,
  sendManualReminder,
  convertQuoteToBooking,
} = await import("./actions");

beforeEach(() => vi.clearAllMocks());

describe("draft-perm actions", () => {
  it("prepareStandaloneQuoteUpload denies without quotes_draft", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: false }));
    expect(await prepareStandaloneQuoteUpload("video/mp4", 1, "mp4")).toEqual({ error: "Permission denied." });
  });

  it("createStandaloneQuote (draft mode) denies without quotes_draft", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: false }));
    const res = await createStandaloneQuote({ customerId: "c", items: [] });
    expect(res).toEqual({ error: "Permission denied." });
  });

  it("createStandaloneQuote with sendImmediately requires quotes_send", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: true, quotes_send: false }));
    const res = await createStandaloneQuote({ customerId: "c", items: [], sendImmediately: true });
    expect(res).toEqual({ error: "Permission denied." });
  });

  it("updateQuoteDraft denies without quotes_draft", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: false }));
    expect(await updateQuoteDraft({ quoteId: "q" })).toEqual({ error: "Permission denied." });
  });
});

describe("send-perm actions", () => {
  it("sendStandaloneQuoteDraft denies without quotes_send", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: false }));
    expect(await sendStandaloneQuoteDraft("q")).toEqual({ error: "Permission denied." });
  });

  it("sendFreshStandaloneQuote denies without quotes_send", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: false }));
    expect(await sendFreshStandaloneQuote("q", "tok")).toEqual({ error: "Permission denied." });
  });

  it("cancelStandaloneQuote denies without quotes_send", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: false }));
    expect(await cancelStandaloneQuote("q")).toEqual({ error: "Permission denied." });
  });
});

describe("reviseQuote", () => {
  const validArgs = {
    quoteId: "q",
    items: [{ description: "Pads", type: "part" as const, quantity: 1, unit_price: 10 }],
    revisionNote: "Added pads",
    channels: ["email" as const],
  };

  it("denies without quotes_send", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: false }));
    expect(await reviseQuote(validArgs)).toEqual({ error: "Permission denied." });
  });

  it("requires a non-empty customer-facing note", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: true }));
    const res = await reviseQuote({ ...validArgs, revisionNote: "   " });
    expect(res).toEqual({ error: "A customer-facing note describing what changed is required." });
  });

  it("requires at least one channel", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: true }));
    const res = await reviseQuote({ ...validArgs, channels: [] });
    expect(res).toEqual({ error: "Choose how to tell the customer." });
  });

  it("requires at least one line item", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: true }));
    const res = await reviseQuote({ ...validArgs, items: [] });
    expect(res).toEqual({ error: "Add at least one line item." });
  });
});

// AI Scan alert #57: a quote line's product_id is read back with the
// service-role client on approval (cost price into the job), so it must be a
// product in this branch's own catalogue.
describe("line products must be the branch's own", () => {
  const foreignLine = { description: "Pads", type: "part" as const, quantity: 1, unit_price: 10, product_id: "p_foreign" };
  const fake = (quotes: Record<string, unknown>[] = []) => {
    const db = createTableFake({
      quotes,
      products: [
        { id: "p_own", location_id: "l_test" },
        { id: "p_foreign", location_id: "l_other" },
      ],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    vi.mocked(requireStaffContext).mockResolvedValue(
      mockStaffContextMember({ quotes_draft: true, quotes_send: true }),
    );
    return db;
  };
  const refused = { error: expect.stringMatching(/isn't in this branch's catalogue/) };

  it("createStandaloneQuote refuses another branch's product", async () => {
    const db = fake();
    expect(await createStandaloneQuote({ customerId: "c", items: [foreignLine] })).toEqual(refused);
    expect(db.writes).toEqual([]);
  });

  it("reviseQuote refuses another branch's product", async () => {
    const db = fake([{ id: "q_1", location_id: "l_test", status: "pending", revision_number: 1, vat_rate: 20 }]);
    const res = await reviseQuote({ quoteId: "q_1", items: [foreignLine], revisionNote: "Pads", channels: ["email"] });
    expect(res).toEqual(refused);
    expect(db.writes).toEqual([]);
  });

  it("updateQuoteDraft refuses another branch's product", async () => {
    const db = fake([{ id: "q_1", location_id: "l_test", status: "draft" }]);
    expect(await updateQuoteDraft({ quoteId: "q_1", items: [foreignLine] })).toEqual(refused);
    expect(db.writes).toEqual([]);
  });
});

describe("updateQuoteDraft", () => {
  const line = { description: "Pads", type: "part" as const, quantity: 2, unit_price: 10 };
  const fake = (quote: Record<string, unknown> = {}) => {
    const db = createTableFake({
      quotes: [{ id: "q_1", quote_type: "job", job_id: "j_1", location_id: "l_test", status: "draft", total: 1, ...quote }],
      quote_items: [
        { id: "qi_1", quote_id: "q_1", description: "Old 1", inspection_item_id: "f_1" },
        { id: "qi_2", quote_id: "q_1", description: "Old 2", inspection_item_id: "f_2" },
      ],
      inspection_items: [
        { id: "f_1", inspection_id: "i_1", outcome: "quoted" },
        { id: "f_2", inspection_id: "i_1", outcome: "quoted" },
      ],
      inspections: [{ id: "i_1", job_id: "j_1", location_id: "l_test" }],
      organizations: [{ id: "o_test", vat_registered: true }],
    });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_draft: true }));
    return db;
  };

  it("replaces the lines and total, keeps a finding's link and frees the one taken off", async () => {
    const db = fake();
    expect(await updateQuoteDraft({ quoteId: "q_1", items: [{ ...line, inspection_item_id: "f_1" }] })).toEqual({ success: true });
    expect(db.tables.quote_items).toEqual([expect.objectContaining({ description: "Pads", inspection_item_id: "f_1" })]);
    expect(db.tables.quotes[0]).toMatchObject({ status: "draft", total: 24 });
    expect(db.tables.inspection_items.map((f) => f.outcome)).toEqual(["quoted", "none"]);
  });

  it("refuses a quote that has been sent", async () => {
    const db = fake({ status: "pending" });
    expect(await updateQuoteDraft({ quoteId: "q_1", items: [line] })).toEqual({ error: "Only draft quotes can be edited." });
    expect(db.writes).toEqual([]);
  });
});

describe("sendManualReminder", () => {
  it("denies without quotes_send", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: false }));
    expect(await sendManualReminder({ quoteId: "q", channels: ["email"] })).toEqual({ error: "Permission denied." });
  });

  it("requires at least one channel", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ quotes_send: true }));
    expect(await sendManualReminder({ quoteId: "q", channels: [] })).toEqual({ error: "Choose how to tell the customer." });
  });
});

describe("convertQuoteToBooking", () => {
  it("denies without bookings permission", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ bookings: false }));
    expect(await convertQuoteToBooking({ quoteId: "q", scheduledAt: "2026-07-10T10:00" })).toEqual({
      error: "Permission denied.",
    });
  });

  it("requires a scheduled time", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ bookings: true }));
    expect(await convertQuoteToBooking({ quoteId: "q", scheduledAt: "  " })).toEqual({
      error: "Pick a date and time for the booking.",
    });
  });
});
