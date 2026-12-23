import { describe, it, expect, vi, beforeEach } from "vitest";
import { createSupabaseMock } from "@/test/helpers/supabase-mock";

vi.mock("@/lib/ai-document-summary", () => ({ summariseDocument: vi.fn() }));
const { summariseDocument } = await import("@/lib/ai-document-summary");
const { runSummary } = await import("./job-document-summaries");
const { summaryState } = await import("./job-documents");

const SUMMARY = {
  documentType: "Invoice", registration: null, summary: "s", keyPoints: [], recommendedWork: [], amounts: [], dates: [],
};
const DOC = { id: "x", storagePath: "p", startedAt: "2026-12-23T12:00:00.000Z" };
const USAGE = { locationId: "l", organizationId: "o", userId: "u" };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const run = (admin: ReturnType<typeof createSupabaseMock>) => runSummary(admin as any, DOC, USAGE);

beforeEach(() => vi.clearAllMocks());

describe("runSummary", () => {
  it("saves the summary only while this run still holds the claim", async () => {
    vi.mocked(summariseDocument).mockResolvedValue({ ok: true, summary: SUMMARY, model: "m" });
    const admin = createSupabaseMock();
    await run(admin);
    expect(admin._chain.update).toHaveBeenCalledWith({
      summary_status: "ready", summary: SUMMARY, summary_model: "m", summary_error: null,
    });
    expect(admin._chain.eq).toHaveBeenCalledWith("summary_started_at", DOC.startedAt);
  });

  it("records why it failed", async () => {
    vi.mocked(summariseDocument).mockResolvedValue({ ok: false, error: "unreadable" });
    const admin = createSupabaseMock();
    await run(admin);
    expect(admin._chain.update).toHaveBeenCalledWith({ summary_status: "failed", summary_error: "unreadable" });
  });

  it("fails without calling the AI if the file can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const admin = createSupabaseMock();
    admin.storage.from().download.mockResolvedValue({ data: null, error: { message: "gone" } });
    await run(admin);
    expect(summariseDocument).not.toHaveBeenCalled();
    expect(admin._chain.update).toHaveBeenCalledWith({ summary_status: "failed", summary_error: "unavailable" });
  });
});

describe("summaryState", () => {
  const row = { summary: null, summary_status: null, summary_error: null, summary_started_at: null };
  const now = Date.parse("2026-12-23T12:10:00Z");

  it("reports none, ready and failed", () => {
    expect(summaryState(row)).toEqual({ status: "none" });
    expect(summaryState({ ...row, summary: SUMMARY, summary_status: "ready" })).toEqual({ status: "ready", summary: SUMMARY });
    expect(summaryState({ ...row, summary_status: "failed", summary_error: "too_long" })).toEqual({ status: "failed", error: "too_long" });
  });

  it("treats a run older than five minutes as failed", () => {
    const pending = (at: string) => summaryState({ ...row, summary_status: "pending", summary_started_at: at }, now);
    expect(pending("2026-12-23T12:06:00Z")).toEqual({ status: "pending" });
    expect(pending("2026-12-23T12:04:00Z")).toEqual({ status: "failed", error: "unavailable" });
  });
});
