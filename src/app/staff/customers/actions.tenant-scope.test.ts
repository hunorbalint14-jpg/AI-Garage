import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alerts #17 / #18 (and draftMessagePreview, same pattern): these
// loaded a customer or vehicle by id alone with the service-role client, so
// staff of one garage could message, or read, another garage's customers.

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(), tenantBookingUrl: vi.fn(() => "https://book.test") }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/whatsapp", () => ({ sendWhatsApp: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(async () => ({ ok: true })),
  tooManyAttemptsError: () => ({ error: "Too many attempts." }),
}));
vi.mock("@/lib/registration", () => ({ normalizeRegistration: (s: string) => s, validateRegistration: () => null }));
vi.mock("@/lib/dvla", () => ({ lookupVehicle: vi.fn() }));
vi.mock("@/lib/dvla-ves", () => ({ lookupVehicleVes: vi.fn() }));
vi.mock("@/lib/dvsa-recalls", () => ({ checkVehicleRecalls: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { sendEmail } = await import("@/lib/email");
const { sendSms } = await import("@/lib/sms");
const { addVehicle, sendReminder, draftMessagePreview, sendDraftedMessage } = await import("./actions");

const victim = { id: "c_theirs", organization_id: "o_other", full_name: "Victim Person", email: "victim@example.com", phone: "+447700900123" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
  const db = createTableFake({
    organizations: [{ id: "o_test", name: "Test Garage", phone: null, ai_brief: null }],
    customers: [victim],
    vehicles: [{ id: "v_theirs", organization_id: "o_other", registration: "AB12CDE", customer: victim }],
    reminders: [],
  });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

describe("customer messaging is scoped to the caller's org", () => {
  it("sendDraftedMessage won't message another garage's customer", async () => {
    const res = await sendDraftedMessage("c_theirs", "Hello", "Phishing text", "Phishing sms", null);
    expect(res).toEqual({ error: "Customer not found." });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("draftMessagePreview won't read another garage's customer", async () => {
    const res = await draftMessagePreview("c_theirs", "Hello", ["email"]);
    expect(res).toHaveProperty("error");
    expect(JSON.stringify(res)).not.toContain("Victim");
  });

  it("sendReminder won't remind another garage's customer by vehicle id", async () => {
    const res = await sendReminder("v_theirs", "mot");
    expect(res).toEqual({ error: "Vehicle not found." });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendSms).not.toHaveBeenCalled();
  });
});

describe("addVehicle", () => {
  const form = () => {
    const fd = new FormData();
    fd.set("registration", "NEW123");
    return fd;
  };

  it("adds the car with the service role, since API roles can only read vehicles", async () => {
    const db = createTableFake({ customers: [{ id: "c_mine", organization_id: "o_test" }], vehicles: [] });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    expect(await addVehicle("c_mine", form())).toEqual({ vehicleId: expect.any(String), customerId: "c_mine" });
    expect(db.tables.vehicles).toContainEqual(expect.objectContaining({ registration: "NEW123", customer_id: "c_mine" }));
  });

  it("won't add a car to another garage's customer", async () => {
    expect(await addVehicle("c_theirs", form())).toEqual({ error: "Customer not found." });
  });
});
