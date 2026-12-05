import { describe, it, expect } from "vitest";
import { productUpdateFields, supplierUpdateFields } from "./catalogue-updates";

// AI Scan alert #40: server actions accept any JSON, so the inline product /
// supplier edits must copy only the editable columns.

describe("productUpdateFields", () => {
  it("passes the inline-edit fields through", () => {
    expect(productUpdateFields({ unit_price: 12.5 })).toEqual({ ok: true, values: { unit_price: 12.5 } });
    expect(productUpdateFields({ cost_price: null, reorder_at: 3, sku: "  AB-1 ", active: false })).toEqual({
      ok: true,
      values: { cost_price: null, reorder_at: 3, sku: "AB-1", active: false },
    });
  });

  it("drops columns that are not editable, such as location_id", () => {
    expect(
      productUpdateFields({ unit_price: 5, location_id: "l_other_tenant", id: "p_x", organization_id: "o_x" }),
    ).toEqual({ ok: true, values: { unit_price: 5 } });
  });

  it("refuses an update made only of non-editable columns", () => {
    expect(productUpdateFields({ location_id: "l_other_tenant" })).toEqual({ ok: false, error: "Nothing to update." });
  });

  it("type-checks each value", () => {
    expect(productUpdateFields({ unit_price: "5" }).ok).toBe(false);
    expect(productUpdateFields({ unit_price: -1 }).ok).toBe(false);
    expect(productUpdateFields({ unit_price: Number.NaN }).ok).toBe(false);
    expect(productUpdateFields({ unit_price: null }).ok).toBe(false);
    expect(productUpdateFields({ stock_qty: Infinity }).ok).toBe(false);
    expect(productUpdateFields({ active: "yes" }).ok).toBe(false);
    expect(productUpdateFields({ sku: { $ne: null } }).ok).toBe(false);
    expect(productUpdateFields({ sku: "x".repeat(101) }).ok).toBe(false);
  });

  it("turns blank text into null", () => {
    expect(productUpdateFields({ sku: "   " })).toEqual({ ok: true, values: { sku: null } });
  });

  it("rejects non-object input", () => {
    for (const bad of [null, "x", 5, [], undefined]) {
      expect(productUpdateFields(bad)).toEqual({ ok: false, error: "Invalid update." });
    }
  });
});

describe("supplierUpdateFields", () => {
  it("passes the editable fields through, trimmed", () => {
    expect(
      supplierUpdateFields({ name: " Acme ", contact_email: "a@b.test", contact_phone: "", notes: null }),
    ).toEqual({ ok: true, values: { name: "Acme", contact_email: "a@b.test", contact_phone: null, notes: null } });
  });

  it("drops location_id and other columns", () => {
    expect(supplierUpdateFields({ notes: "n", location_id: "l_other_tenant" })).toEqual({
      ok: true,
      values: { notes: "n" },
    });
  });

  it("refuses an empty or non-text name", () => {
    expect(supplierUpdateFields({ name: "  " })).toEqual({ ok: false, error: "Name cannot be empty." });
    expect(supplierUpdateFields({ name: 7 })).toEqual({ ok: false, error: "Name cannot be empty." });
  });
});
