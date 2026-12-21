import { describe, expect, it } from "vitest";
import { depositPctForTotal } from "./deposit-policy";

describe("depositPctForTotal", () => {
  it("applies to every quote when no minimum is set", () => {
    expect(depositPctForTotal(20, null, 1)).toBe(20);
    expect(depositPctForTotal(20, undefined, 5000)).toBe(20);
  });

  it("applies from the minimum upwards, inclusive", () => {
    expect(depositPctForTotal(20, 500, 499.99)).toBe(0);
    expect(depositPctForTotal(20, 500, 500)).toBe(20);
    expect(depositPctForTotal(20, 500, 1200)).toBe(20);
  });

  it("is 0 when deposits are off, whatever the minimum", () => {
    expect(depositPctForTotal(0, null, 1000)).toBe(0);
    expect(depositPctForTotal(null, 500, 1000)).toBe(0);
  });
});
