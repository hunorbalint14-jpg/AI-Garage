import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alerts #19 / #20: reminder draft + send loaded a vehicle and its
// customer by vehicle id alone with the service-role client.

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
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { sendSms } = await import("@/lib/sms");
const { draftReminderPreview, sendReminderDraft } = await import("./actions");

const victim = { id: "c_theirs", full_name: "Victim Person", email: "victim@example.com", phone: "+447700900123" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
  const db = createTableFake({
    organizations: [{ id: "o_test", name: "Test Garage", phone: null, ai_brief: null }],
    vehicles: [
      { id: "v_theirs", organization_id: "o_other", registration: "AB12CDE", make: "Ford", model: "Focus", mot_expiry: "2027-01-01", customer: victim },
    ],
    reminders: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

describe("reminders are scoped to the caller's org", () => {
  it("draftReminderPreview won't draft with another garage's customer details", async () => {
    const res = await draftReminderPreview("v_theirs", "mot");
    expect(res).toEqual({ error: "Vehicle or customer not found." });
  });

  it("sendReminderDraft won't message another garage's customer", async () => {
    const res = await sendReminderDraft("v_theirs", "mot", "Phishing", "Phishing", {
      email: true,
      sms: true,
      whatsapp: false,
    });
    expect(res).toEqual({ error: "Vehicle or customer not found." });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendSms).not.toHaveBeenCalled();
  });
});
