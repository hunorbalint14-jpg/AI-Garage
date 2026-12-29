import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(), tenantBookingUrl: (_slug: string, path = "/book") => `https://x${path}` }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/ai-usage", () => ({ recordAiUsage: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { sendSms } = await import("@/lib/sms");
const { draftWinBackPreview, sendWinBack, dismissWinBack } = await import("./actions");

beforeEach(() => vi.clearAllMocks());

describe.each([
  ["draftWinBackPreview", () => draftWinBackPreview("v1")],
  ["sendWinBack", () => sendWinBack("v1", "subj", null, null, { email: true, sms: false, whatsapp: false })],
  ["dismissWinBack", () => dismissWinBack("v1")],
])("%s denies without campaigns perm", (_name, run) => {
  it("returns Permission denied", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ campaigns: false }));
    expect(await run()).toEqual({ error: "Permission denied." });
  });
});

// Issue #792
it("every win-back message says how to stop them", async () => {
  const ctx = mockStaffContext();
  const customer = {
    id: "c_1", full_name: "Sam", email: "sam@example.test", phone: "07700900000",
    marketing_email_consent: true, marketing_sms_consent: true, anonymized_at: null,
  };
  const db = createTableFake({ vehicles: [{ id: "v1", organization_id: ctx.organization.id, location_id: "another-branch", registration: "AB12CDE", make: "Ford", customer }] });
  vi.mocked(requireStaffContext).mockResolvedValue(ctx);
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  vi.mocked(sendEmail).mockResolvedValue({ success: true, messageId: "m" });
  vi.mocked(sendSms).mockResolvedValue({ success: true, messageSid: "s" } as never);

  await sendWinBack("v1", "subj", "Hello", "Hello", { email: true, sms: true, whatsapp: false });

  const link = vi.mocked(sendEmail).mock.calls[0][0].unsubscribe!;
  expect(link.pageUrl).toMatch(/\/unsubscribe\?u=.{20,}/);
  expect(vi.mocked(sendSms).mock.calls[0][0].body).toContain(`Opt out: ${link.pageUrl}`);
});
