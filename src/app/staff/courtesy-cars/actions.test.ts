import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContextMember } from "@/test/helpers/staff-context-mock";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const {
  addCourtesyCar,
  setCourtesyCarActive,
  checkOutCourtesyCar,
  returnCourtesyCar,
  setLoanDueBack,
  prepareLoanPhotoUploads,
  attachLoanPhotos,
} = await import("./actions");

beforeEach(() => vi.clearAllMocks());

const emptyForm = () => new FormData();

describe.each([
  ["addCourtesyCar", () => addCourtesyCar(emptyForm())],
  ["setCourtesyCarActive", () => setCourtesyCarActive("c1", false)],
  ["checkOutCourtesyCar", () => checkOutCourtesyCar(emptyForm())],
  ["setLoanDueBack", () => setLoanDueBack("l1", "2027-01-05T17:00")],
  ["returnCourtesyCar", () => returnCourtesyCar(emptyForm())],
  ["prepareLoanPhotoUploads", () => prepareLoanPhotoUploads("l1", "out", [{ mime: "image/jpeg", size: 1, ext: "jpg" }])],
  ["attachLoanPhotos", () => attachLoanPhotos("l1", "out", ["p"])],
])("%s denies without bookings perm", (_name, run) => {
  it("returns Permission denied", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ bookings: false }));
    expect(await run()).toEqual({ error: "Permission denied." });
  });
});
