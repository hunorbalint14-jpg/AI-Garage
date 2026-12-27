import { describe, expect, it } from "vitest";
import {
  bookingInvoiceLines,
  checkoutLines,
  DEFAULT_VISITS,
  inAreas,
  milesText,
  normalizePostcode,
  parseVisitSettings,
  priceVisit,
  readVisitDetails,
  validateVisitSettings,
  visitAddressLine,
} from "./visits";

const form = (values: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
};
const setFee = { place: "seller", charge: "set_fee", fee: "35", areas: "sm1, SM2 cr;sm1", travelMinutes: "30", atOnce: "1" };
const perMile = { place: "both", charge: "per_mile", pricePerMile: "0.75", maxMiles: "25", travelMinutes: "45", atOnce: "2" };

const goFurther = { ...setFee, further: "on", minimumFee: "40", pricePerMile: "0.75", maxMiles: "25" };

describe("validateVisitSettings", () => {
  it("keeps only what the chosen way of charging needs", () => {
    expect(validateVisitSettings(form(setFee), false)).toEqual({
      value: { ...DEFAULT_VISITS, place: "seller", charge: "set_fee", fee: 35, areas: ["SM1", "SM2", "CR"], travelMinutes: 30, atOnce: 1 },
    });
    expect(validateVisitSettings(form(perMile), true)).toEqual({
      value: { ...DEFAULT_VISITS, place: "both", charge: "per_mile", pricePerMile: 0.75, maxMiles: 25, travelMinutes: 45, atOnce: 2 },
    });
    expect(validateVisitSettings(form(goFurther), true)).toMatchObject({
      value: { charge: "set_fee", fee: 35, areas: ["SM1", "SM2", "CR"], further: true, minimumFee: 40, pricePerMile: 0.75, maxMiles: 25 },
    });
    // Only an option of the set fee.
    expect(validateVisitSettings(form({ ...goFurther, charge: "per_mile" }), true)).toMatchObject({ value: { further: false, minimumFee: 0 } });
    expect(validateVisitSettings(form({ ...setFee, suggestAddresses: "on" }), true)).toMatchObject({ value: { suggestAddresses: true } });
    expect(validateVisitSettings(form({ ...perMile, place: "garage" }), true)).toEqual({ value: DEFAULT_VISITS });
  });

  it.each([
    ["no place", { ...setFee, place: "" }],
    ["a place that isn't one", { ...setFee, place: "toString" }],
    ["no fee", { ...setFee, fee: "" }],
    ["a negative fee", { ...setFee, fee: "-1" }],
    ["no areas", { ...setFee, areas: " , " }],
    ["a full postcode as an area", { ...setFee, areas: "SM1 4AB" }],
    ["no price per mile", { ...perMile, pricePerMile: "0" }],
    ["no furthest distance", { ...perMile, maxMiles: "" }],
    ["going further with no minimum fee", { ...goFurther, minimumFee: "" }],
    ["going further with no price per mile", { ...goFurther, pricePerMile: "" }],
    ["going further with no furthest distance", { ...goFurther, maxMiles: "" }],
    ["travel that isn't a number", { ...perMile, travelMinutes: "soon" }],
    ["nobody to send", { ...perMile, atOnce: "0" }],
  ])("refuses %s", (_what, values) => {
    expect(validateVisitSettings(form(values), true)).toHaveProperty("error");
  });

  it("won't charge per mile from a branch with no address", () => {
    expect(validateVisitSettings(form(perMile), false)).toEqual({ error: expect.stringContaining("address") });
    expect(validateVisitSettings(form(goFurther), false)).toEqual({ error: expect.stringContaining("address") });
  });

  it("treats a branch that never set this as garage only", () => {
    expect(parseVisitSettings(null)).toEqual(DEFAULT_VISITS);
  });
});

describe("postcodes", () => {
  it("tidies a full postcode and refuses anything else", () => {
    expect(normalizePostcode(" sm14ab ")).toBe("SM1 4AB");
    expect(normalizePostcode("ec1a 1bb")).toBe("EC1A 1BB");
    expect(normalizePostcode("SM1")).toBeNull();
    expect(normalizePostcode("12 High Street")).toBeNull();
  });

  it("SM1 doesn't cover SM11, and CR covers all of Croydon", () => {
    expect(inAreas("SM1 4AB", ["SM1"])).toBe(true);
    expect(inAreas("SM11 4AB", ["SM1"])).toBe(false);
    expect(inAreas("CR0 2XX", ["CR"])).toBe(true);
    expect(inAreas("SW1A 1AA", ["SW1"])).toBe(true);
    expect(inAreas("S1 2AB", ["SM1", "SW"])).toBe(false);
  });
});

describe("priceVisit", () => {
  const miles = (n: number) => n * 1609.344;
  const fixed = { ...DEFAULT_VISITS, place: "seller" as const, fee: 35, areas: ["SM1"] };
  const byMile = { ...DEFAULT_VISITS, place: "seller" as const, charge: "per_mile" as const, pricePerMile: 0.75, maxMiles: 25 };

  it("charges the set fee inside the area only", () => {
    expect(priceVisit(fixed, "SM1 4AB", null)).toEqual({ kind: "fee", pence: 3500 });
    expect(priceVisit(fixed, "SM2 4AB", null)).toEqual({ kind: "too_far" });
  });

  it("charges the miles there and back, and the buyer can check the sum", () => {
    expect(priceVisit(byMile, "SM1 4AB", miles(12.34))).toEqual({ kind: "fee", pence: 1845, miles: 24.6 });
  });

  it("stops at the furthest distance", () => {
    expect(priceVisit(byMile, "SM1 4AB", miles(25))).toMatchObject({ kind: "fee", miles: 50 });
    expect(priceVisit(byMile, "SM1 4AB", miles(25.1))).toEqual({ kind: "too_far" });
  });

  it("outside the area, charges a minimum fee plus the miles if the garage goes further", () => {
    const both = { ...fixed, further: true, minimumFee: 40, pricePerMile: 0.75, maxMiles: 25 };
    expect(priceVisit(both, "SM1 4AB", null)).toEqual({ kind: "fee", pence: 3500 });
    const quote = priceVisit(both, "SM2 4AB", miles(12.34));
    expect(quote).toEqual({ kind: "fee", pence: 5845, miles: 24.6, minimumPence: 4000 });
    expect(milesText(quote as never)).toBe(", which is £40.00 plus £18.45 for 24.6 miles there and back");
    expect(priceVisit(both, "SM2 4AB", miles(25.1))).toEqual({ kind: "too_far" });
    expect(priceVisit(both, "SM2 4AB", null)).toEqual({ kind: "unknown" });
  });

  it("never guesses a distance it couldn't look up", () => {
    expect(priceVisit(byMile, "SM1 4AB", null)).toEqual({ kind: "unknown" });
  });
});

describe("the call-out fee as its own line", () => {
  it("on the payment page", () => {
    const service = { name: "Inspection", description: "On Monday", pence: 12000 };
    expect(checkoutLines(service, { postcode: "SM1 4AB", pence: 3500 }).map((l) => [l.price_data.product_data.name, l.price_data.unit_amount])).toEqual([
      ["Inspection", 12000],
      ["Call-out fee, visit to SM1 4AB", 3500],
    ]);
    // Covered by a plan: only the call-out fee is left to pay.
    expect(checkoutLines({ ...service, pence: 0 }, { postcode: "SM1 4AB", pence: 3500 })).toHaveLength(1);
    expect(checkoutLines(service, null)).toHaveLength(1);
  });

  it("on the invoice, without changing the total", () => {
    // £120 + £35 with VAT in both.
    const lines = bookingInvoiceLines({ service: "Inspection", subtotal: 129.17, vatRate: 20, visitPostcode: "SM1 4AB", visitFee: 35 });
    expect(lines).toEqual([
      { description: "Inspection", net: 100 },
      { description: "Call-out fee, visit to SM1 4AB", net: 29.17 },
    ]);
    expect(bookingInvoiceLines({ service: "Inspection", subtotal: 100, vatRate: 20, visitPostcode: null, visitFee: null })).toEqual([
      { description: "Inspection", net: 100 },
    ]);
    expect(bookingInvoiceLines({ service: "Inspection", subtotal: 35, vatRate: 0, visitPostcode: "SM1 4AB", visitFee: 35 })).toHaveLength(1);
  });
});

describe("the seller's details", () => {
  const details = { visitPostcode: "sm14ab", visitAddress: "12 High Street\nSutton", sellerName: "Sam", sellerPhone: "07700 900123" };

  it("are all needed, and go on one line", () => {
    expect(readVisitDetails(form(details))).toEqual({
      value: { visit_postcode: "SM1 4AB", visit_address: "12 High Street, Sutton", seller_name: "Sam", seller_phone: "07700 900123" },
    });
    for (const missing of Object.keys(details)) expect(readVisitDetails(form({ ...details, [missing]: "" }))).toHaveProperty("error");
  });

  it("leave the postcode behind once deleted", () => {
    expect(visitAddressLine({ visit_postcode: "SM1 4AB", visit_address: "12 High Street" })).toBe("12 High Street, SM1 4AB");
    expect(visitAddressLine({ visit_postcode: "SM1 4AB", visit_address: null })).toBe("SM1 4AB");
    expect(visitAddressLine({ visit_postcode: null, visit_address: null })).toBeNull();
  });
});
