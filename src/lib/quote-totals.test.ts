import { describe, it, expect } from "vitest";
import { computeTotals } from "./quote-service-shared";

// Issue #786: VAT was added to MOT fees and to quotes from garages that aren't registered.
describe("computeTotals", () => {
  const lines = [
    { quantity: 1, unit_price: 100 },
    { quantity: 1, unit_price: 54.85, no_vat: true },
  ];
  it("adds VAT only to the lines that carry it", () => {
    expect(computeTotals(lines, 20)).toEqual({ subtotal: 154.85, vat: 20, total: 174.85 });
  });
  it("adds none for a garage that isn't VAT registered", () => {
    expect(computeTotals(lines, 0)).toEqual({ subtotal: 154.85, vat: 0, total: 154.85 });
  });
});
