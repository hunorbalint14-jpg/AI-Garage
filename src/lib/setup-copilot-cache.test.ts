import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { withCacheBreakpoint } = await import("./setup-copilot");

describe("withCacheBreakpoint", () => {
  it("marks the last block of the last message and leaves the stored messages alone", () => {
    const stored = [
      { role: "user" as const, content: "Owner: hi" },
      { role: "assistant" as const, content: [{ type: "text" as const, text: "Hello" }] },
      { role: "user" as const, content: [{ type: "tool_result" as const, tool_use_id: "t1", content: "ok" }] },
    ];
    const out = withCacheBreakpoint(stored);
    expect(out[2].content).toEqual([{ type: "tool_result", tool_use_id: "t1", content: "ok", cache_control: { type: "ephemeral" } }]);
    expect(out[0]).toBe(stored[0]);
    expect(stored[2].content[0]).not.toHaveProperty("cache_control");
  });

  it("turns a plain-string message into a marked text block", () => {
    const out = withCacheBreakpoint([{ role: "user", content: "Owner: hi" }]);
    expect(out[0].content).toEqual([{ type: "text", text: "Owner: hi", cache_control: { type: "ephemeral" } }]);
  });

  it("returns an empty conversation unchanged", () => {
    expect(withCacheBreakpoint([])).toEqual([]);
  });
});
