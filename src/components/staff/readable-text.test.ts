import { execSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { onBrandColor } from "./staff-modules";

describe("staff portal text", () => {
  // Staff read these screens at arm's length in a workshop.
  it("is never smaller than 12px", () => {
    const small = execSync(
      String.raw`grep -rnE 'text-\[([0-9]|1[01])(\.[0-9]+)?px\]' src/app/staff src/components/staff --include=*.tsx || true`,
      { encoding: "utf8" },
    );
    expect(small, "Use text-xs (12px) as the smallest size and text-sm for working text").toBe("");
  });

  it("picks the text colour that reads better on the garage's brand colour", () => {
    expect(onBrandColor("#dc2626")).toBe("#ffffff");
    expect(onBrandColor("#1e3a8a")).toBe("#ffffff");
    expect(onBrandColor("#facc15")).toBe("#0e1014");
    expect(onBrandColor("#ffffff")).toBe("#0e1014");
  });
});
