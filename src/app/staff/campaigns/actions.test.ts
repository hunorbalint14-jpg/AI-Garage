import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmailBatch: vi.fn(), tenantBookingUrl: (_slug: string, path = "/book") => `https://x${path}` }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/text-allowance", async (original) => ({ ...(await original<object>()), textsThisMonth: vi.fn() }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/ai-messages", () => ({ draftBroadcastMessage: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmailBatch } = await import("@/lib/email");
const { sendSms } = await import("@/lib/sms");
const { textsThisMonth } = await import("@/lib/text-allowance");
const { draftBroadcastMessage } = await import("@/lib/ai-messages");
const { draftBroadcastPreview, sendBroadcast } = await import("./actions");

beforeEach(() => vi.clearAllMocks());

describe.each([
  ["draftBroadcastPreview", () => draftBroadcastPreview("topic", ["email"])],
  ["sendBroadcast", () => sendBroadcast("subj", null, null, null)],
])("%s denies without campaigns perm", (_name, run) => {
  it("returns Permission denied", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ campaigns: false }));
    expect(await run()).toEqual({ error: "Permission denied." });
  });
});

describe("a campaign to 2,100 customers", () => {
  const setup = (failOn?: string) => {
    const ctx = mockStaffContext();
    const customers = Array.from({ length: 2101 }, (_, i) => ({
      id: `c_${i}`,
      organization_id: ctx.organization.id,
      preferred_location_id: ctx.location.id,
      email: `c${i}@example.test`,
      phone: i === 0 ? "07700900000" : null,
      marketing_email_consent: i !== 2100, // the last one never agreed
      marketing_sms_consent: true,
      anonymized_at: null,
    }));
    const db = createTableFake({ customers, organizations: [], locations: [] }, { failOn });
    vi.mocked(requireStaffContext).mockResolvedValue(ctx);
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    vi.mocked(sendEmailBatch).mockImplementation(async (items) => items.map(() => ({ success: true, error: null, messageId: null })));
    vi.mocked(sendSms).mockResolvedValue({ success: true, messageSid: "s" } as never);
    vi.mocked(textsThisMonth).mockResolvedValue({ used: 0, limit: 200 });
    return db;
  };

  it("previews only the customers who can get it", async () => {
    setup();
    vi.mocked(draftBroadcastMessage).mockResolvedValue({ subject: "s", email: "e", sms: "t" } as never);
    expect(await draftBroadcastPreview("topic", ["email", "sms"])).toMatchObject({ emailCount: 2100, smsCount: 1 });
  });

  it("reaches everyone who agreed, each with their own way to stop it", async () => {
    const db = setup();
    expect(await sendBroadcast("Offer", "Hello", "Hello", null)).toMatchObject({ emailSent: 2100, smsSent: 1, skippedNoEmailConsent: 1 });
    const mails = vi.mocked(sendEmailBatch).mock.calls.flatMap(([items]) => items);
    expect(new Set(mails.map((m) => m.to)).size).toBe(2100);
    expect(new Set(mails.map((m) => m.unsubscribe?.pageUrl)).size).toBe(2100);
    expect(vi.mocked(sendSms).mock.calls[0][0].body).toContain(`Opt out: ${mails[0].unsubscribe!.pageUrl}`);
    expect(db.tables.reminders).toHaveLength(2101);
  });

  it("sends nothing at all when the month's texts won't cover it", async () => {
    setup();
    vi.mocked(textsThisMonth).mockResolvedValue({ used: 199, limit: 200 });
    expect(await sendBroadcast("Offer", "Hello", "a".repeat(200), null)).toEqual({ error: expect.stringContaining("has 1 left this month") });
    expect(sendEmailBatch).not.toHaveBeenCalled();
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("sends nothing when the unsubscribe links can't be saved", async () => {
    setup("unsubscribe_tokens");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendBroadcast("Offer", "Hello", null, null)).toHaveProperty("error");
    expect(sendEmailBatch).not.toHaveBeenCalled();
  });
});
