import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext } from "@/test/helpers/staff-context-mock";
import { createTableFake } from "@/test/helpers/table-fake";

// AI Scan alert #14: the Google review link and privacy policy URL were saved
// without checking the scheme. The review page passes the review URL to
// window.location.assign, so a javascript: URL ran in the garage's site.

vi.mock("@/lib/staff-context", () => ({
  requireStaffContext: vi.fn(),
  invalidateStaffLocationCacheForOrg: vi.fn(),
}));
vi.mock("@/lib/tenant-data", () => ({ invalidateTenantCacheForOrg: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { updateOrganization } = await import("./actions");

let db: ReturnType<typeof createTableFake>;

function form(links: { googleReviewUrl?: string; privacyPolicyUrl?: string }) {
  const fd = new FormData();
  fd.set("name", "Test Garage");
  for (const [k, v] of Object.entries(links)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext({ orgRole: "owner" }));
  db = createTableFake({ organizations: [{ id: "o_test", name: "Test Garage" }] });
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
});

describe("updateOrganization customer-facing links", () => {
  it("saves ordinary https links", async () => {
    const res = await updateOrganization(
      form({ googleReviewUrl: "https://g.page/r/abc/review", privacyPolicyUrl: "https://test.example/privacy" }),
    );
    expect(res).not.toHaveProperty("error");
    expect(db.tables.organizations[0]).toMatchObject({
      google_review_url: "https://g.page/r/abc/review",
      privacy_policy_url: "https://test.example/privacy",
    });
  });

  it.each([
    ["googleReviewUrl", "javascript:alert(document.cookie)", /Google review link/],
    ["googleReviewUrl", "data:text/html,<script>alert(1)</script>", /Google review link/],
    ["privacyPolicyUrl", "javascript:alert(1)", /privacy policy link/],
    ["privacyPolicyUrl", "/privacy", /privacy policy link/],
  ])("refuses %s = %s and saves nothing", async (field, value, message) => {
    const res = await updateOrganization(form({ [field]: value }));
    expect(res).toEqual({ error: expect.stringMatching(message) });
    expect(db.writes).toEqual([]);
  });

  it("still lets the links be cleared", async () => {
    const res = await updateOrganization(form({ googleReviewUrl: "", privacyPolicyUrl: "" }));
    expect(res).not.toHaveProperty("error");
    expect(db.tables.organizations[0]).toMatchObject({ google_review_url: null, privacy_policy_url: null });
  });
});
