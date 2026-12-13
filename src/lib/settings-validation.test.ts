import { describe, it, expect } from "vitest";
import { normaliseVatRegistration, normaliseWeeklyHours, hoursMirror } from "./settings-validation";

describe("normaliseVatRegistration", () => {
  it("keeps a valid number and structure when registered", () => {
    expect(
      normaliseVatRegistration({ vatRegistered: true, vatNumber: " GB123456789 ", businessStructure: "limited_company" }),
    ).toEqual({ value: { vatRegistered: true, vatNumber: "GB123456789", businessStructure: "limited_company" } });
  });

  it("drops the number when not registered", () => {
    expect(normaliseVatRegistration({ vatRegistered: false, vatNumber: "GB123456789", businessStructure: "sole_trader" })).toEqual({
      value: { vatRegistered: false, vatNumber: null, businessStructure: "sole_trader" },
    });
  });

  it("rejects a malformed number", () => {
    expect(normaliseVatRegistration({ vatRegistered: true, vatNumber: "12345" })).toEqual({
      error: "That doesn't look like a UK VAT number (e.g. GB123456789).",
    });
  });

  it("nulls an unknown structure", () => {
    const out = normaliseVatRegistration({ vatRegistered: true, vatNumber: null, businessStructure: "llp" });
    expect("value" in out && out.value.businessStructure).toBeNull();
  });
});

describe("normaliseWeeklyHours", () => {
  it("keeps valid days and drops invalid ones", () => {
    expect(
      normaliseWeeklyHours({ 1: { open: 480, close: 1080 }, 2: { open: 600, close: 500 }, 9: { open: 0, close: 60 } }),
    ).toEqual({ 1: { open: 480, close: 1080 } });
  });

  it("returns null when nothing is open", () => {
    expect(normaliseWeeklyHours({})).toBeNull();
    expect(normaliseWeeklyHours(null)).toBeNull();
  });
});

describe("hoursMirror", () => {
  it("spans the earliest open and latest close hour", () => {
    expect(hoursMirror({ 1: { open: 510, close: 1050 }, 6: { open: 480, close: 750 } })).toEqual({ start: 8, end: 18 });
  });
});
