import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { mockStaffContextMember, mockStaffContext } from "@/test/helpers/staff-context-mock";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { saveQuoteDepositPct } = await import("./quote-deposit-actions");

beforeEach(() => vi.clearAllMocks());

describe("saveQuoteDepositPct", () => {
  it("denies location user (org_settings is hard-locked)", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ org_settings: true }));
    expect(await saveQuoteDepositPct(new FormData())).toEqual({ error: "Permission denied." });
  });

  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };

  it("saves the percent with the smallest quote it applies to, or every quote when blank", async () => {
    const db = createTableFake({ organizations: [{ id: "o_test" }] });
    vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
    expect(await saveQuoteDepositPct(form({ pct: "20", min_total: "500" }))).toEqual({ success: true, pct: 20, minTotal: 500 });
    expect(db.tables.organizations[0]).toMatchObject({ quote_deposit_pct: 20, quote_deposit_min_total: 500 });
    expect(await saveQuoteDepositPct(form({ pct: "20", min_total: "" }))).toEqual({ success: true, pct: 20, minTotal: null });
    expect(db.tables.organizations[0]).toMatchObject({ quote_deposit_min_total: null });
  });

  it("refuses a bad minimum without saving", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
    expect(await saveQuoteDepositPct(form({ pct: "20", min_total: "-5" }))).toHaveProperty("error");
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
