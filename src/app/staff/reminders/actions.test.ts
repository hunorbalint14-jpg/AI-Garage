import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";

import { createTableFake } from "@/test/helpers/table-fake";
vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(), tenantBookingUrl: vi.fn(() => "https://book") }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class { messages = { create: vi.fn() }; },
}));
vi.mock("@/lib/ai-messages", () => ({
  fallbackReminderMessage: vi.fn(() => ""),
  fallbackSmsReminderMessage: vi.fn(() => ""),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { sendSms } = await import("@/lib/sms");
const { draftReminderPreview, sendReminderDraft } = await import("./actions");

beforeEach(() => vi.clearAllMocks());

describe.each([
  ["draftReminderPreview", () => draftReminderPreview("v_1", "mot")],
  ["sendReminderDraft", () => sendReminderDraft("v_1", "mot", null, null, { email: false, sms: false, whatsapp: false })],
])("%s denies without reminders perm", (_name, run) => {
  it("returns Permission denied", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ reminders: false }));
    expect(await run()).toEqual({ error: "Permission denied." });
  });
});

// Issue #948
describe("sendReminderDraft says what really went out", () => {
  const both = { email: true, sms: true, whatsapp: false };
  beforeEach(async () => {
    const ctx = mockStaffContext();
    const customer = { id: "c_1", full_name: "Sam", email: "sam@example.test", phone: "07700900000" };
    const db = createTableFake({
      vehicles: [{ id: "v_1", organization_id: ctx.organization.id, registration: "AB12CDE", mot_expiry: "2027-01-16", customer }],
    });
    vi.mocked(requireStaffContext).mockResolvedValue(ctx);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    vi.mocked(sendSms).mockResolvedValue({ success: false, error: "No number" });
  });

  it("is an error when every message failed", async () => {
    vi.mocked(sendEmail).mockResolvedValue({ success: false, error: "Down" });
    expect(await sendReminderDraft("v_1", "mot", "Hi", "Hi", both)).toEqual({
      error: "Nothing was sent. Didn't send: email (Down), SMS (No number).",
    });
  });

  it("names the one that failed when the other went out", async () => {
    vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "m" });
    expect(await sendReminderDraft("v_1", "mot", "Hi", "Hi", both)).toEqual({
      success: true,
      channels: ["email"],
      failed: ["SMS (No number)"],
    });
  });

  it("sends nothing when a chosen channel has no words", async () => {
    expect(await sendReminderDraft("v_1", "mot", "Hi", " ", both)).toHaveProperty("error");
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
