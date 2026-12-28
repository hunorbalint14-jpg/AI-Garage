import { execSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("staff portal text", () => {
  // Staff read these screens at arm's length in a workshop.
  it("is never smaller than 12px", () => {
    const small = execSync(
      String.raw`grep -rnE 'text-\[([0-9]|1[01])(\.[0-9]+)?px\]' src/app/staff src/components/staff --include=*.tsx || true`,
      { encoding: "utf8" },
    );
    expect(small, "Use text-xs (12px) as the smallest size and text-sm for working text").toBe("");
  });
});
