import { describe, it, expect } from "vitest";
import { labourPrefillPrice } from "./labour-rate";

describe("labourPrefillPrice", () => {
  it("fills a blank or zero price on a labour line", () => {
    expect(labourPrefillPrice("labour", "", 65)).toBe("65.00");
    expect(labourPrefillPrice("labour", "0", 72.5)).toBe("72.50");
    expect(labourPrefillPrice("labour", "0.00", 72.5)).toBe("72.50");
  });

  it("never overwrites a price already there", () => {
    expect(labourPrefillPrice("labour", "80", 65)).toBeNull();
  });

  it("does nothing for other line types or without a rate", () => {
    expect(labourPrefillPrice("part", "", 65)).toBeNull();
    expect(labourPrefillPrice("labour", "", null)).toBeNull();
    expect(labourPrefillPrice("labour", "", 0)).toBeNull();
  });
});
