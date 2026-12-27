import { describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/ai-allowance", () => ({ assertAiAllowance: vi.fn() }));
vi.mock("@/lib/ai-usage", () => ({ recordAiUsage: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));

const { parseRewriteResponse, rewriteInspectionFindings } = await import("./ai-inspection");

const IDS = ["a", "b", "c"];

describe("parseRewriteResponse", () => {
  it("parses a plain JSON response", () => {
    const raw = JSON.stringify({
      findings: [
        { id: "a", summary: "Front brake pads are worn.", repair: "Replace front pads", catalogue: 2 },
        { id: "b", summary: "Tyre is below the legal limit.", repair: null, catalogue: null },
      ],
    });
    const out = parseRewriteResponse(raw, IDS, 3);
    expect(out).toEqual([
      { id: "a", summary: "Front brake pads are worn.", repair: "Replace front pads", catalogueIndex: 2 },
      { id: "b", summary: "Tyre is below the legal limit.", repair: null, catalogueIndex: null },
    ]);
  });

  it("strips markdown code fences", () => {
    const raw = '```json\n{"findings":[{"id":"a","summary":"Worn."}]}\n```';
    const out = parseRewriteResponse(raw, IDS, 0);
    expect(out).toHaveLength(1);
    expect(out[0].catalogueIndex).toBeNull();
  });

  it("drops unknown ids and keeps the first occurrence of duplicates", () => {
    const raw = JSON.stringify({
      findings: [
        { id: "zzz", summary: "Not one of ours." },
        { id: "a", summary: "First." },
        { id: "a", summary: "Second — ignored." },
      ],
    });
    const out = parseRewriteResponse(raw, IDS, 0);
    expect(out).toEqual([{ id: "a", summary: "First.", repair: null, catalogueIndex: null }]);
  });

  it("nulls out-of-range catalogue picks instead of failing", () => {
    const raw = JSON.stringify({
      findings: [
        { id: "a", summary: "Ok.", catalogue: 4 },
        { id: "b", summary: "Ok.", catalogue: 0 },
        { id: "c", summary: "Ok.", catalogue: 3 },
      ],
    });
    const out = parseRewriteResponse(raw, IDS, 3);
    expect(out.map((f) => f.catalogueIndex)).toEqual([null, null, 3]);
  });

  it("skips findings with an empty summary", () => {
    const raw = JSON.stringify({ findings: [{ id: "a", summary: "  " }, { id: "b", summary: "Fine." }] });
    const out = parseRewriteResponse(raw, IDS, 0);
    expect(out.map((f) => f.id)).toEqual(["b"]);
  });

  it("throws on malformed JSON", () => {
    expect(() => parseRewriteResponse("not json at all", IDS, 0)).toThrow();
  });

  it("caps summary and repair length", () => {
    const raw = JSON.stringify({
      findings: [{ id: "a", summary: "x".repeat(1500), repair: "y".repeat(500), catalogue: null }],
    });
    const out = parseRewriteResponse(raw, IDS, 0);
    expect(out[0].summary).toHaveLength(1000);
    expect(out[0].repair).toHaveLength(200);
  });
});

describe("rewriteInspectionFindings", () => {
  it("tells the model when the reader doesn't own the car", async () => {
    create.mockResolvedValue({ content: [{ type: "text", text: '{"findings":[]}' }], usage: {} });
    const findings = [{ id: "a", section: "Bodywork", label: "Dents", rag: "amber" as const, note: "small dent" }];
    for (const prePurchase of [true, false]) {
      await rewriteInspectionFindings({ vehicle: "Ford", findings, catalogue: [], prePurchase });
    }
    const [buyer, owner] = create.mock.calls.map(([request]) => request.messages[0].content);
    expect(buyer).toContain("does not own it");
    expect(owner).not.toContain("does not own it");
  });
});
