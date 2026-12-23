import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import { createSupabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/lib/staff-context", () => ({ requireStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  enforceRateLimit: vi.fn(),
}));
vi.mock("@/lib/job-document-summaries", () => ({ claimSummary: vi.fn(), runSummary: vi.fn() }));
vi.mock("@/lib/job-documents", async (original) => ({
  ...(await original<typeof import("@/lib/job-documents")>()),
  removeJobDocuments: vi.fn(),
}));

const { requireStaffContext } = await import("@/lib/staff-context");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { isFeatureEnabled } = await import("@/lib/feature-flags");
const { logAudit } = await import("@/lib/audit");
const { removeJobDocuments } = await import("@/lib/job-documents");
const { after } = await import("next/server");
const { enforceRateLimit } = await import("@/lib/rate-limit");
const { claimSummary } = await import("@/lib/job-document-summaries");
const { prepareJobDocument, confirmJobDocument, deleteJobDocument, summariseJobDocument } = await import("./actions");

const PDF = { filename: "J Smith warranty.pdf", mime: "application/pdf", sizeBytes: 1000 };
const HERE = { id: "x", job_id: "j_1", location_id: "l_test", storage_path: "l_test/j_1/x.pdf", status: "uploading" };

function useAdmin(data: unknown, count = 0) {
  const admin = createSupabaseMock({ data });
  admin._chain.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: null, error: null, count }).then(resolve);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createAdminClient).mockReturnValue(admin as any);
  return admin;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isFeatureEnabled).mockResolvedValue(true);
  vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContext());
  vi.mocked(removeJobDocuments).mockResolvedValue({ removed: 1 });
  vi.mocked(enforceRateLimit).mockResolvedValue({ ok: true });
  vi.mocked(claimSummary).mockResolvedValue("2026-12-23T12:00:00.000Z");
});

describe.each([
  ["prepareJobDocument", () => prepareJobDocument("j_1", PDF)],
  ["confirmJobDocument", () => confirmJobDocument("x")],
  ["deleteJobDocument", () => deleteJobDocument("x")],
  ["summariseJobDocument", () => summariseJobDocument("x")],
])("%s access", (_name, run) => {
  it("refuses while the feature is off", async () => {
    vi.mocked(isFeatureEnabled).mockResolvedValue(false);
    expect(await run()).toEqual({ error: "Job documents are not enabled." });
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("refuses without the bookings permission", async () => {
    vi.mocked(requireStaffContext).mockResolvedValue(mockStaffContextMember({ bookings: false }));
    expect(await run()).toEqual({ error: "Permission denied." });
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("refuses a job or document from another branch", async () => {
    const admin = useAdmin({ ...HERE, location_id: "l_other" });
    expect(await run()).toEqual({ error: expect.stringContaining("not found") });
    expect(admin.storage.from).not.toHaveBeenCalled();
    expect(removeJobDocuments).not.toHaveBeenCalled();
  });
});

describe("prepareJobDocument", () => {
  it.each([
    ["a non-PDF", { ...PDF, mime: "image/png" }],
    ["an empty file", { ...PDF, sizeBytes: 0 }],
    ["a file over 20 MB", { ...PDF, sizeBytes: 20 * 1024 * 1024 + 1 }],
  ])("refuses %s", async (_n, args) => {
    const admin = useAdmin(HERE);
    expect(await prepareJobDocument("j_1", args)).toHaveProperty("error");
    expect(admin._chain.insert).not.toHaveBeenCalled();
  });

  it("refuses a 21st document", async () => {
    const admin = useAdmin(HERE, 20);
    expect(await prepareJobDocument("j_1", PDF)).toEqual({ error: "Up to 20 documents per job." });
    expect(admin._chain.insert).not.toHaveBeenCalled();
  });

  it("records the upload before handing out the URL", async () => {
    const admin = useAdmin(HERE);
    const res = await prepareJobDocument("j_1", PDF);
    expect(res).toMatchObject({ success: true, url: "https://upload.test" });
    const documentId = (res as { documentId: string }).documentId;
    expect(admin._chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({ id: documentId, job_id: "j_1", storage_path: `l_test/j_1/${documentId}.pdf` }),
    );
  });
});

describe("confirmJobDocument", () => {
  it("lists a real PDF and keeps its filename out of the audit log", async () => {
    const admin = useAdmin(HERE);
    expect(await confirmJobDocument("x")).toEqual({ success: true });
    expect(admin._chain.update).toHaveBeenCalledWith({ status: "ready", size_bytes: 8 });
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "job_document.upload", metadata: { document_id: "x", size_bytes: 8 } }),
    );
  });

  it("removes a file that only claims to be a PDF", async () => {
    const admin = useAdmin(HERE);
    admin.storage.from().download.mockResolvedValue({ data: new Blob(["<html>"]), error: null });
    expect(await confirmJobDocument("x")).toEqual({ error: "That file isn't a PDF." });
    expect(removeJobDocuments).toHaveBeenCalledWith(admin, { documentId: "x" });
    expect(admin._chain.update).not.toHaveBeenCalled();
  });
});

describe("deleteJobDocument", () => {
  it("removes the document and records it", async () => {
    const admin = useAdmin(HERE);
    expect(await deleteJobDocument("x")).toEqual({ success: true });
    expect(removeJobDocuments).toHaveBeenCalledWith(admin, { documentId: "x" });
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "job_document.delete" }));
  });

  it("doesn't claim success when storage fails", async () => {
    useAdmin(HERE);
    vi.mocked(removeJobDocuments).mockResolvedValue({ error: "down" });
    expect(await deleteJobDocument("x")).toHaveProperty("error");
    expect(logAudit).not.toHaveBeenCalled();
  });
});

const summariesOff = () =>
  vi.mocked(isFeatureEnabled).mockImplementation(async (key) => key !== "job_document_summaries");

describe("summaries", () => {
  it("start by themselves after an upload", async () => {
    useAdmin(HERE);
    expect(await confirmJobDocument("x")).toEqual({ success: true });
    expect(after).toHaveBeenCalledOnce();
  });

  it("never start while their flag is off", async () => {
    summariesOff();
    useAdmin(HERE);
    expect(await confirmJobDocument("x")).toEqual({ success: true });
    useAdmin({ ...HERE, status: "ready" });
    expect(await summariseJobDocument("x")).toEqual({ error: "Document summaries are not enabled." });
    expect(claimSummary).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("keep the upload when the rate limit stops them", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(enforceRateLimit).mockResolvedValue({ ok: false, retryAfter: 30 });
    useAdmin(HERE);
    expect(await confirmJobDocument("x")).toEqual({ success: true });
    useAdmin({ ...HERE, status: "ready" });
    expect(await summariseJobDocument("x")).toHaveProperty("error");
    expect(after).not.toHaveBeenCalled();
  });

  it("can be asked for again, and that is audited", async () => {
    useAdmin({ ...HERE, status: "ready" });
    expect(await summariseJobDocument("x")).toEqual({ success: true });
    expect(after).toHaveBeenCalledOnce();
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "job_document.summarise" }));
  });

  it("don't run twice at once, or on an unchecked upload", async () => {
    useAdmin(HERE);
    expect(await summariseJobDocument("x")).toEqual({ error: "Document not found." });
    vi.mocked(claimSummary).mockResolvedValue(null);
    useAdmin({ ...HERE, status: "ready" });
    expect(await summariseJobDocument("x")).toEqual({ error: "This PDF is already being summarised." });
    expect(after).not.toHaveBeenCalled();
  });
});
