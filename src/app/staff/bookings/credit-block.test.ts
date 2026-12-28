import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createSupabaseMock } from "@/test/helpers/supabase-mock";

// AI Scan alert #13: createBooking skipped the whole credit check when the
// form carried confirmCredit=1, so any staff member could book past an
// account's credit block that only owners/admins may override.

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(), tenantBookingUrl: vi.fn(() => "https://book.test") }));
vi.mock("@/lib/sms", () => ({ sendSms: vi.fn() }));
vi.mock("@/lib/bay-availability", () => ({ bayCapacityAt: vi.fn().mockResolvedValue({ available: true, totalBays: 3 }), isBayFreeAt: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/account", () => ({ checkCredit: vi.fn() }));
// Stop right after the credit step: a closed day returns timeWarning, which
// proves the credit check let the booking through.
vi.mock("@/lib/location-hours-check", () => ({
  checkLocationHoursAt: vi.fn(async () => ({ status: "closed_day", weekly: {} })),
}));
vi.mock("@/lib/business-hours", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/business-hours")>()),
  formatWeeklySummary: () => "closed",
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { checkCredit } = await import("@/lib/account");
const { createBooking } = await import("./actions");

function form(confirmCredit: boolean) {
  const fd = new FormData();
  fd.set("customerId", "c_1");
  fd.set("scheduledAt", "2026-12-24T10:00:00Z");
  fd.set("type", "service");
  if (confirmCredit) fd.set("confirmCredit", "1");
  return fd;
}

const asStaff = () =>
  mockStaffContext({ orgRole: null, locationRole: "service_advisor", locationPermissions: { bookings: true } as never });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createAdminClient).mockReturnValue(createSupabaseMock() as never);
});

describe("createBooking credit control", () => {
  it("blocks ordinary staff on a blocked account even with confirmCredit=1", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(asStaff());
    vi.mocked(checkCredit).mockResolvedValue({ state: "block", balance: 900, limit: 500 } as never);
    expect(await createBooking(form(true))).toEqual({
      error: expect.stringMatching(/owner or admin must approve/i),
    });
    expect(checkCredit).toHaveBeenCalled();
  });

  it("lets an owner confirm past a block", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
    vi.mocked(checkCredit).mockResolvedValue({ state: "block", balance: 900, limit: 500 } as never);
    expect(await createBooking(form(false))).toEqual({ creditWarning: expect.stringMatching(/Credit limit reached/) });
    expect(await createBooking(form(true))).toHaveProperty("timeWarning");
  });

  it("still lets staff confirm through a warn-only overage", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(asStaff());
    vi.mocked(checkCredit).mockResolvedValue({ state: "warn", balance: 600, limit: 500 } as never);
    expect(await createBooking(form(false))).toEqual({ creditWarning: expect.stringMatching(/Over credit limit/) });
    expect(await createBooking(form(true))).toHaveProperty("timeWarning");
  });
});
