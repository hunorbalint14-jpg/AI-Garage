import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { DASHBOARD_TILES } from "@/lib/dashboard";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { saveDashboardTiles } = await import("./dashboard-tiles-actions");

const update = vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createAdminClient).mockReturnValue({ from: () => ({ update }) } as never);
});

describe("saveDashboardTiles", () => {
  it("denies branch staff", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ org_settings: true }));
    expect(await saveDashboardTiles(new FormData())).toEqual({ error: "Permission denied." });
    expect(update).not.toHaveBeenCalled();
  });

  it("hides the tiles that weren't ticked, and ignores unknown ones", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
    const form = new FormData();
    for (const t of DASHBOARD_TILES) if (t.key !== "low_stock") form.append("tile", t.key);
    form.append("tile", "nonsense");
    expect(await saveDashboardTiles(form)).toEqual({ success: true });
    expect(update).toHaveBeenCalledWith({ dashboard_hidden_tiles: ["low_stock"] });
  });
});
