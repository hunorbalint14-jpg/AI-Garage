import { describe, it, expect } from "vitest";
import { csvCell, neutraliseFormula } from "./csv";

describe("neutraliseFormula", () => {
  it.each([
    '=HYPERLINK("https://evil.example","Click")',
    "+cmd|' /C calc'!A0",
    "-2+3+cmd|' /C calc'!A0",
    "@SUM(1+1)*cmd|' /C calc'!A0",
    "\t=1+1",
    "\r=1+1",
  ])("prefixes a formula-looking cell: %s", (value) => {
    expect(neutraliseFormula(value)).toBe(`'${value}`);
  });

  it("leaves numbers and phone-like values alone", () => {
    for (const value of ["+44 7700 900123", "-12.50", "(01632) 960 001", "07700-900-123"]) {
      expect(neutraliseFormula(value)).toBe(value);
    }
  });

  it("leaves ordinary text alone", () => {
    expect(neutraliseFormula("Jo Bloggs")).toBe("Jo Bloggs");
    expect(neutraliseFormula("a=b")).toBe("a=b");
  });
});

describe("csvCell", () => {
  it("neutralises then quotes when needed", () => {
    expect(csvCell('=HYPERLINK("x","y")')).toBe(`"'=HYPERLINK(""x"",""y"")"`);
    expect(csvCell("=1+1")).toBe("'=1+1");
  });

  it("keeps existing behaviour for plain values", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(true)).toBe("true");
    expect(csvCell("Smith, Jo")).toBe('"Smith, Jo"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });
});
