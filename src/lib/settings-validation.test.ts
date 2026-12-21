import { describe, it, expect } from "vitest";
import { normaliseVatRegistration, normaliseWeeklyHours, hoursMirror } from "./settings-validation";
import { normaliseDepositMinTotal, normaliseDepositPct, normaliseNoShowFee, normaliseQuoteValidityDays, normaliseHourlyRate, normalisePartsMarkupPct } from "./settings-validation";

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

  it("stores one canonical form however the number was typed", () => {
    for (const typed of ["GB 987 6543 21", "gb987654321", "987 654 321"]) {
      expect(normaliseVatRegistration({ vatRegistered: true, vatNumber: typed })).toMatchObject({
        value: { vatNumber: "GB987654321" },
      });
    }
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

describe("pricing policy validators", () => {
  it("deposit minimum: blank or 0 means every quote", () => {
    for (const v of [null, undefined, "", " ", 0, "0"]) expect(normaliseDepositMinTotal(v)).toEqual({ value: null });
    expect(normaliseDepositMinTotal("£1,000")).toEqual({ value: 1000 });
    for (const v of ["abc", -1, 100001]) expect(normaliseDepositMinTotal(v)).toHaveProperty("error");
  });

  it("deposit: 0 to 100, 2dp, numeric text allowed", () => {
    expect(normaliseDepositPct("25%")).toEqual({ value: 25 });
    expect(normaliseDepositPct(12.345)).toEqual({ value: 12.35 });
    expect(normaliseDepositPct(101)).toHaveProperty("error");
    expect(normaliseDepositPct("abc")).toHaveProperty("error");
  });

  it("no-show fee: pounds to pence, capped at £100", () => {
    expect(normaliseNoShowFee("£25")).toEqual({ value: 2500 });
    expect(normaliseNoShowFee(0)).toEqual({ value: 0 });
    expect(normaliseNoShowFee(100.01)).toHaveProperty("error");
  });

  it("quote validity: whole days 1 to 365", () => {
    expect(normaliseQuoteValidityDays("30")).toEqual({ value: 30 });
    expect(normaliseQuoteValidityDays(0)).toHaveProperty("error");
    expect(normaliseQuoteValidityDays(7.5)).toHaveProperty("error");
  });

  it("hourly rate and parts markup", () => {
    expect(normaliseHourlyRate("72.50")).toEqual({ value: 72.5 });
    expect(normaliseHourlyRate(-1)).toHaveProperty("error");
    expect(normalisePartsMarkupPct("50%")).toEqual({ value: 50 });
    expect(normalisePartsMarkupPct(301)).toHaveProperty("error");
  });
});
