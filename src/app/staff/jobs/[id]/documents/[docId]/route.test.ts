import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createSupabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/lib/staff-context", () => ({ getStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: vi.fn() }));

const { getStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { isFeatureEnabled } = await import("@/lib/feature-flags");
const { GET } = await import("./route");

const DOC = { job_id: "j_1", location_id: "l_test", storage_path: "p", status: "ready" };
const open = () =>
  GET(new NextRequest("http://t.test/staff/jobs/j_1/documents/x"), {
    params: Promise.resolve({ id: "j_1", docId: "x" }),
  });

function useDoc(data: unknown) {
  const admin = createSupabaseMock({ data });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createAdminClient).mockReturnValue(admin as any);
  return admin;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isFeatureEnabled).mockResolvedValue(true);
  vi.mocked(getStaffContext).mockResolvedValue(mockStaffContext());
});

describe("GET job document", () => {
  it("redirects to a short-lived link that isn't cached", async () => {
    const admin = useDoc(DOC);
    const res = await open();
    expect(res.headers.get("location")).toBe("https://read.test/");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(admin.storage.from().createSignedUrl).toHaveBeenCalledWith("p", 60);
  });

  it("sends a signed-out visitor to log in", async () => {
    vi.mocked(getStaffContext).mockResolvedValue(null);
    expect((await open()).headers.get("location")).toBe("http://t.test/staff/login");
  });

  it.each([
    ["another branch's document", { ...DOC, location_id: "l_other" }],
    ["a document from a different job", { ...DOC, job_id: "j_2" }],
    ["an unchecked upload", { ...DOC, status: "uploading" }],
    ["an unknown id", null],
  ])("returns 404 for %s", async (_n, data) => {
    const admin = useDoc(data);
    expect((await open()).status).toBe(404);
    expect(admin.storage.from).not.toHaveBeenCalled();
  });

  it("returns 404 without the permission or with the feature off", async () => {
    useDoc(DOC);
    vi.mocked(getStaffContext).mockResolvedValue(mockStaffContextMember({ bookings: false }));
    expect((await open()).status).toBe(404);
    vi.mocked(getStaffContext).mockResolvedValue(mockStaffContext());
    vi.mocked(isFeatureEnabled).mockResolvedValue(false);
    expect((await open()).status).toBe(404);
  });
});
