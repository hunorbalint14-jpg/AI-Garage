// Pure inventory helpers. No server/DB imports so this is safe to import from
// both server and client components.

// A product is low on stock when a reorder threshold is set and current stock
// is at or below it. No threshold (null) → never flagged low here (callers can
// still treat 0 as out-of-stock separately).
export function isLowStock(stockQty: number, reorderAt: number | null): boolean {
  return reorderAt != null && stockQty <= reorderAt;
}

export type ReorderLine = { productId: string; description: string; quantity: number; unitCost: number };
export type ReorderGroup = { supplierId: string | null; supplierName: string | null; lines: ReorderLine[] };

// Low-stock products that aren't already on an open order, one group per
// supplier because an order goes to one supplier. A product's supplier is free
// text, so it only picks a saved supplier when the names match.
// shortcut: orders up to twice the reorder level, add a target level per
// product if garages want their own amounts.
export function suggestReorders(
  products: {
    id: string;
    name: string;
    supplier: string | null;
    cost_price: number | null;
    stock_qty: number;
    reorder_at: number | null;
  }[],
  suppliers: { id: string; name: string }[],
  onOrder: Set<string>,
): ReorderGroup[] {
  const supplierByName = new Map(suppliers.map((s) => [s.name.trim().toLowerCase(), s]));
  const groups = new Map<string, ReorderGroup>();
  for (const p of products) {
    if (!isLowStock(p.stock_qty, p.reorder_at) || onOrder.has(p.id)) continue;
    const name = p.supplier?.trim() || null;
    const key = name?.toLowerCase() ?? "";
    const saved = supplierByName.get(key);
    let group = groups.get(key);
    if (!group) {
      group = { supplierId: saved?.id ?? null, supplierName: saved?.name ?? name, lines: [] };
      groups.set(key, group);
    }
    group.lines.push({
      productId: p.id,
      description: p.name,
      quantity: Math.max(1, 2 * (p.reorder_at ?? 0) - p.stock_qty),
      unitCost: Number(p.cost_price ?? 0),
    });
  }
  return [...groups.values()];
}
