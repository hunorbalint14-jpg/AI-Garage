// Allow-lists for the inline product / supplier edits (AI Scan alert #40).
//
// updateProduct and updateSupplier are server actions, and a server action
// accepts whatever JSON the caller sends: the TypeScript parameter type is not
// checked at runtime. Passing the object straight to .update() let a caller
// set any column, e.g. location_id to move a product into another branch or
// tenant. These helpers copy only the editable columns, check each value's
// type, and drop everything else.

type Result<T> = { ok: true; values: T } | { ok: false; error: string };

type Field = (value: unknown) => { ok: true; value: unknown } | { ok: false; error: string };

const money = (label: string, nullable: boolean): Field => (v) => {
  if (v === null && nullable) return { ok: true, value: null };
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return { ok: true, value: v };
  return { ok: false, error: `${label} must be a number of 0 or more.` };
};

const quantity = (label: string, nullable: boolean): Field => (v) => {
  if (v === null && nullable) return { ok: true, value: null };
  if (typeof v === "number" && Number.isFinite(v)) return { ok: true, value: v };
  return { ok: false, error: `${label} must be a number.` };
};

// Optional text: trimmed, empty becomes null.
const text = (label: string, max: number): Field => (v) => {
  if (v === null) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: `${label} must be text.` };
  const t = v.trim();
  if (t.length > max) return { ok: false, error: `${label} is too long (max ${max} characters).` };
  return { ok: true, value: t || null };
};

const requiredText = (label: string, max: number): Field => (v) => {
  if (typeof v !== "string" || !v.trim()) return { ok: false, error: `${label} cannot be empty.` };
  const t = v.trim();
  if (t.length > max) return { ok: false, error: `${label} is too long (max ${max} characters).` };
  return { ok: true, value: t };
};

const bool = (label: string): Field => (v) =>
  typeof v === "boolean" ? { ok: true, value: v } : { ok: false, error: `${label} must be true or false.` };

function pick<T>(input: unknown, schema: Record<string, Field>): Result<T> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "Invalid update." };
  }
  const values: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(schema)) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    const raw = (input as Record<string, unknown>)[key];
    if (raw === undefined) continue;
    const res = check(raw);
    if (!res.ok) return res;
    values[key] = res.value;
  }
  if (Object.keys(values).length === 0) return { ok: false, error: "Nothing to update." };
  return { ok: true, values: values as T };
}

export type ProductUpdate = Partial<{
  unit_price: number;
  cost_price: number | null;
  stock_qty: number;
  reorder_at: number | null;
  sku: string | null;
  supplier: string | null;
  active: boolean;
}>;

const PRODUCT_FIELDS: Record<keyof ProductUpdate, Field> = {
  unit_price: money("Price", false),
  cost_price: money("Cost price", true),
  stock_qty: quantity("Stock", false),
  reorder_at: quantity("Reorder level", true),
  sku: text("SKU", 100),
  supplier: text("Supplier", 200),
  active: bool("Active"),
};

export function productUpdateFields(input: unknown): Result<ProductUpdate> {
  return pick<ProductUpdate>(input, PRODUCT_FIELDS);
}

export type SupplierUpdate = Partial<{
  name: string;
  contact_email: string | null;
  contact_phone: string | null;
  notes: string | null;
}>;

const SUPPLIER_FIELDS: Record<keyof SupplierUpdate, Field> = {
  name: requiredText("Name", 200),
  contact_email: text("Email", 320),
  contact_phone: text("Phone", 50),
  notes: text("Notes", 2000),
};

export function supplierUpdateFields(input: unknown): Result<SupplierUpdate> {
  return pick<SupplierUpdate>(input, SUPPLIER_FIELDS);
}
