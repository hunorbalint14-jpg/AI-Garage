import { describe, it, expect } from "vitest";
import { e164 } from "./phone";

describe("e164", () => {
  it.each([
    "07700 900123", "07700900123", "(07700) 900-123", "7700900123",
    "447700900123", "+447700900123", "00447700900123", "+44 (0)7700 900123",
  ])("%s", (typed) => expect(e164(typed)).toBe("+447700900123"));

  it("leaves other countries and landlines right", () => {
    expect(e164("+1 555 010 9999")).toBe("+15550109999");
    expect(e164("0161 496 0000")).toBe("+441614960000");
  });

  it("is null when there is no number", () => {
    expect([e164(null), e164(""), e164("n/a")]).toEqual([null, null, null]);
  });
});
