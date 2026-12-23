import { describe, it, expect, vi, beforeEach } from "vitest";

const { countTokens, create } = vi.hoisted(() => ({ countTokens: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/ai-allowance", () => ({ assertAiAllowance: vi.fn() }));
vi.mock("@anthropic-ai/sdk", async (original) => {
  const actual = await original<typeof import("@anthropic-ai/sdk")>();
  class Fake {
    beta = { messages: { countTokens, create } };
  }
  return { ...actual, default: Object.assign(Fake, { ...actual, APIError: actual.APIError }) };
});
vi.mock("@/lib/ai-usage", () => ({ recordAiUsage: vi.fn() }));

const { BadRequestError, ContentTooLargeError } = await import("@anthropic-ai/sdk");
const { recordAiUsage } = await import("@/lib/ai-usage");
const { summariseDocument, tidySummary, DOCUMENT_SUMMARY_MODEL } = await import("./ai-document-summary");

const SUMMARY = {
  documentType: "Inspection report",
  registration: "AB19 CDE",
  summary: "Front pads are at 2 mm.",
  keyPoints: [{ text: "Front pads 2 mm", page: 1 }],
  recommendedWork: [],
  amounts: [{ label: "Quoted", amount: "£180.00", page: 2 }],
  dates: [],
};
const reply = (over: object = {}) => ({
  model: DOCUMENT_SUMMARY_MODEL,
  stop_reason: "end_turn",
  usage: { input_tokens: 10, output_tokens: 5 },
  content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(SUMMARY) }],
  ...over,
});
const badRequest = (message: string) =>
  new BadRequestError(400, { error: { message } }, message, new Headers());

const PDF = new TextEncoder().encode("%PDF-1.7");
const CTX = { locationId: "l", organizationId: "o", userId: "u" };
const run = () => summariseDocument(PDF, CTX);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  countTokens.mockResolvedValue({ input_tokens: 5000 });
  create.mockResolvedValue(reply());
});

describe("summariseDocument", () => {
  it("sends the PDF before the request, with no tools, and records usage", async () => {
    expect(await run()).toEqual({ ok: true, summary: SUMMARY, model: DOCUMENT_SUMMARY_MODEL });
    const params = create.mock.calls[0]![0];
    expect(params.messages[0].content.map((b: { type: string }) => b.type)).toEqual(["document", "text"]);
    expect(params.messages[0].content[0].source.data).toBe(Buffer.from("%PDF-1.7").toString("base64"));
    expect(params.tools).toBeUndefined();
    expect(recordAiUsage).toHaveBeenCalledWith(expect.objectContaining({ ...CTX, feature: "document_summary" }));
  });

  it("doesn't pay for a summary of a PDF that is too long", async () => {
    countTokens.mockResolvedValue({ input_tokens: 100_001 });
    expect(await run()).toEqual({ ok: false, error: "too_long" });
    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ["refusal", "declined"],
    ["max_tokens", "unavailable"],
    ["schema_enforcement_failed", "unavailable"],
  ])("ignores the output on %s but still records usage", async (stop_reason, error) => {
    create.mockResolvedValue(reply({ stop_reason }));
    expect(await run()).toEqual({ ok: false, error });
    expect(recordAiUsage).toHaveBeenCalled();
  });

  it.each([
    ["no text", []],
    ["cut-off JSON", [{ type: "text", text: '{"documentType":"Insp' }]],
    ["the wrong shape", [{ type: "text", text: "{}" }]],
  ])("reports failure on %s", async (_n, content) => {
    create.mockResolvedValue(reply({ content }));
    expect(await run()).toEqual({ ok: false, error: "unavailable" });
  });

  it.each([
    [badRequest("The PDF specified is password protected."), "unreadable"],
    [badRequest("The PDF specified was not valid."), "unreadable"],
    [badRequest("A maximum of 600 PDF pages may be provided."), "too_long"],
    [new ContentTooLargeError(413, {}, "Request too large", new Headers()), "too_long"],
    [badRequest("Your credit balance is too low to access the Anthropic API."), "unavailable"],
    [new Error("network"), "unavailable"],
  ])("maps %s to %s", async (err, error) => {
    countTokens.mockRejectedValue(err);
    expect(await run()).toEqual({ ok: false, error });
  });
});

describe("tidySummary", () => {
  it("bounds lengths and counts, and drops empty items and impossible pages", () => {
    const out = tidySummary({
      ...SUMMARY,
      registration: "  ",
      summary: "x".repeat(5000),
      keyPoints: [{ text: " ", page: 1 }, ...Array.from({ length: 30 }, () => ({ text: "a", page: 0 }))],
    });
    expect(out.registration).toBeNull();
    expect(out.summary).toHaveLength(2000);
    expect(out.keyPoints).toHaveLength(12);
    expect(out.keyPoints[0]).toEqual({ text: "a", page: null });
  });
});
