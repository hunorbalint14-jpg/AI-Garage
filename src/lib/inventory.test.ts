import { describe, it, expect } from "vitest";
import { isLowStock, suggestReorders } from "./inventory";

describe("isLowStock", () => {
  it("flags stock at or below the reorder threshold", () => {
    expect(isLowStock(2, 3)).toBe(true); // below
    expect(isLowStock(3, 3)).toBe(true); // at
    expect(isLowStock(0, 0)).toBe(true); // zero threshold, zero stock
  });

  it("does not flag stock above the threshold", () => {
    expect(isLowStock(4, 3)).toBe(false);
  });

  it("never flags when no threshold is set", () => {
    expect(isLowStock(0, null)).toBe(false);
    expect(isLowStock(100, null)).toBe(false);
  });
});

describe("suggestReorders", () => {
  const product = { supplier: null, cost_price: 5, stock_qty: 2, reorder_at: 6 };

  it("groups low stock by supplier, whatever the case of the name", () => {
    const groups = suggestReorders(
      [
        { ...product, id: "pads", name: "Pads", supplier: " gsf " },
        { ...product, id: "discs", name: "Discs", supplier: "GSF" },
        { ...product, id: "oil", name: "Oil", supplier: "Someone else" },
        { ...product, id: "bulb", name: "Bulb", stock_qty: 0, reorder_at: 0, cost_price: null },
      ],
      [{ id: "s_1", name: "GSF" }],
      new Set(),
    );
    expect(groups.map((g) => [g.supplierId, g.supplierName, g.lines.map((l) => l.productId)])).toEqual([
      ["s_1", "GSF", ["pads", "discs"]],
      [null, "Someone else", ["oil"]],
      [null, null, ["bulb"]],
    ]);
    expect(groups[0].lines[0]).toEqual({ productId: "pads", description: "Pads", quantity: 10, unitCost: 5 });
    expect(groups[2].lines[0]).toMatchObject({ quantity: 1, unitCost: 0 });
  });

  it("leaves out parts with enough stock and parts already on order", () => {
    const products = [
      { ...product, id: "plenty", name: "Plenty", stock_qty: 7 },
      { ...product, id: "coming", name: "Coming" },
    ];
    expect(suggestReorders(products, [], new Set(["coming"]))).toEqual([]);
  });
});
