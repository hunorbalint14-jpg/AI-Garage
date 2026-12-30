"use client";

import { useState, useTransition, useMemo } from "react";
import { Plus, Search, Trash2, ShoppingCart, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createProduct, updateProduct, deleteProduct, adjustStock } from "./actions";
import { useConfirm } from "@/components/confirm-provider";
import { PRODUCT_CATEGORIES, SUPPLIERS } from "./constants";
import { trySave } from "@/lib/try-save";
import { isLowStock } from "@/lib/inventory";

type Product = {
  id: string;
  name: string;
  category: string;
  sku: string | null;
  supplier: string | null;
  unit_price: number;
  cost_price: number | null;
  stock_qty: number;
  reorder_at: number | null;
  active: boolean;
};

const fmt = (n: number) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

export function ProductManager({ products, canEdit }: { products: Product[]; canEdit: boolean }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [lowOnly, setLowOnly] = useState(false);
  const [showAdd, setShowAdd] = useState(false);

  const filtered = useMemo(() => {
    return products.filter((p) => {
      if (category !== "all" && p.category !== category) return false;
      if (lowOnly && !isLowStock(p.stock_qty, p.reorder_at)) return false;
      if (query) {
        const q = query.toLowerCase();
        if (!p.name.toLowerCase().includes(q) && !p.sku?.toLowerCase().includes(q) && !p.supplier?.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [products, query, category, lowOnly]);

  const lowCount = useMemo(() => products.filter((p) => isLowStock(p.stock_qty, p.reorder_at)).length, [products]);

  const totalStockValue = products.reduce((sum, p) => sum + (p.cost_price ?? 0) * p.stock_qty, 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Stat label="Products" value={String(products.length)} />
        <Stat label="In stock" value={String(products.reduce((s, p) => s + (p.stock_qty > 0 ? 1 : 0), 0))} />
        <Stat label="Low stock" value={String(products.filter((p) => isLowStock(p.stock_qty, p.reorder_at)).length)} accent="text-ws-amber" />
        <Stat label="Stock value" value={fmt(totalStockValue)} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search products"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, SKU, supplier…"
            className="pl-9"
          />
        </div>
        <select
          aria-label="Filter by category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-md border bg-background px-3 py-2 text-sm"
        >
          <option value="all">All categories</option>
          {PRODUCT_CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setLowOnly((v) => !v)}
          aria-pressed={lowOnly}
          className={`rounded-md border px-3 py-2 text-sm transition-colors ${lowOnly ? "border-amber-500 bg-ws-amber-bg text-ws-amber dark:bg-amber-950/40 dark:text-amber-400" : "hover:bg-muted"}`}
        >
          Low stock{lowCount > 0 ? ` (${lowCount})` : ""}
        </button>
        {canEdit && !showAdd && (
          <Button onClick={() => setShowAdd(true)} className="ml-auto">
            <Plus className="mr-1.5 h-4 w-4" />
            Add product
          </Button>
        )}
      </div>

      {showAdd && canEdit && <AddProductForm onDone={() => setShowAdd(false)} />}

      <div className="@container/list overflow-x-auto rounded-lg border">
        <table className="phone-cards w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Category</th>
              <th className="px-3 py-2 font-medium">SKU</th>
              <th className="px-3 py-2 font-medium text-right">Cost</th>
              <th className="px-3 py-2 font-medium text-right">Price</th>
              <th className="px-3 py-2 font-medium text-right">Stock</th>
              <th className="px-3 py-2 font-medium text-right">Reorder at</th>
              <th className="px-3 py-2 font-medium">Order online</th>
              {canEdit && <th className="px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={9} className="p-8 text-center text-muted-foreground">{products.length === 0 ? "No products yet." : "No products match."}</td></tr>
            ) : (
              filtered.map((p) => (
                <ProductRow key={p.id} product={p} canEdit={canEdit} />
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-lg border p-3">
      <div className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">{label}</div>
      <div className={`mt-1 text-xl font-bold ${accent ?? ""}`}>{value}</div>
    </div>
  );
}

function ProductRow({ product, canEdit }: { product: Product; canEdit: boolean }) {
  const confirm = useConfirm();
  const [price, setPrice] = useState(product.unit_price.toFixed(2));
  const [cost, setCost] = useState(product.cost_price?.toFixed(2) ?? "");
  const [sku, setSku] = useState(product.sku ?? "");
  const [reorder, setReorder] = useState(String(product.reorder_at ?? ""));
  /** What's being typed in the stock box; null shows the real count. */
  const [stock, setStock] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function run(action: () => Promise<{ error: string } | { success: true }>, undo?: () => void) {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await trySave(action);
      if ("error" in result) {
        undo?.();
        setError(result.error);
      } else setSaved(true);
    });
  }

  function savePrice() {
    const undo = () => setPrice(product.unit_price.toFixed(2));
    if (!price.trim()) {
      undo();
      return setError("A product needs a price. Use 0 if it's free.");
    }
    if (Number(price) !== product.unit_price) run(() => updateProduct(product.id, { unit_price: Number(price) }), undo);
  }
  function saveCost() {
    const next = cost.trim() ? Number(cost) : null;
    if (next !== product.cost_price) run(() => updateProduct(product.id, { cost_price: next }), () => setCost(product.cost_price?.toFixed(2) ?? ""));
  }
  function saveSku() {
    if (sku !== (product.sku ?? "")) run(() => updateProduct(product.id, { sku: sku || null }), () => setSku(product.sku ?? ""));
  }
  function saveReorder() {
    const next = reorder.trim() ? Number(reorder) : null;
    if (next !== product.reorder_at) run(() => updateProduct(product.id, { reorder_at: next }), () => setReorder(String(product.reorder_at ?? "")));
  }
  // shortcut: a typed count is applied as the difference from the count on screen,
  // so two people counting the same product at once can end up off.
  function saveStock() {
    const typed = stock?.trim();
    setStock(null);
    if (!typed) return;
    const next = Number(typed);
    if (!Number.isInteger(next) || next < 0) return setError("Enter the stock as a whole number.");
    if (next !== product.stock_qty) handleStock(next - product.stock_qty);
  }

  async function handleDelete() {
    const ok = await confirm({
      title: `Delete product "${product.name}"?`,
      description: "The product and its stock record are removed from this branch.",
      confirmLabel: "Delete product",
      destructive: true,
    });
    if (!ok) return;
    run(() => deleteProduct(product.id));
  }

  function handleStock(delta: number) {
    run(() => adjustStock(product.id, delta));
  }

  const low = isLowStock(product.stock_qty, product.reorder_at);
  const stockClass = product.stock_qty === 0 ? "text-ws-red" : low ? "text-ws-amber" : "";

  const inputClass = "rounded border bg-background px-2 py-1 text-base md:text-xs pointer-coarse:min-h-11";
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.currentTarget.blur();
  };

  return (
    <tr className="border-t">
      <td className="px-3 py-2">
        {product.name}
        <p role="status" className="text-xs font-normal text-ws-green empty:hidden">
          {saved && !pending ? "Saved" : ""}
        </p>
        {error && <p role="alert" className="text-xs font-normal text-ws-red">{error}</p>}
      </td>
      <td data-label="Category" className="px-3 py-2 text-xs text-muted-foreground max-sm:basis-[calc(50%-0.5rem)] narrow:flex narrow:flex-col narrow:items-start">{product.category}</td>
      <td data-label="SKU" className="px-3 py-2 max-sm:basis-[calc(50%-0.5rem)] narrow:flex narrow:flex-col narrow:items-start">
        {canEdit ? (
          <input
            aria-label={`SKU for ${product.name}`}
            type="text"
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            onBlur={saveSku}
            onKeyDown={onEnter}
            placeholder="—"
            className={`w-24 font-mono ${inputClass}`}
          />
        ) : (
          <span className="font-mono text-xs">{product.sku ?? "—"}</span>
        )}
      </td>
      <td data-label="Cost" className="px-3 py-2 text-right max-sm:basis-[calc(50%-0.5rem)] narrow:flex narrow:flex-col narrow:items-start">
        {canEdit ? (
          <input
            aria-label={`Cost price of ${product.name}`}
            type="number"
            step="0.01"
            min="0"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            onBlur={saveCost}
            onKeyDown={onEnter}
            placeholder="—"
            className={`w-20 text-right tabular-nums ${inputClass}`}
          />
        ) : (
          <span className="tabular-nums">{product.cost_price === null ? "—" : fmt(product.cost_price)}</span>
        )}
      </td>
      <td data-label="Price" className="px-3 py-2 text-right max-sm:basis-[calc(50%-0.5rem)] narrow:flex narrow:flex-col narrow:items-start">
        {canEdit ? (
          <input
            aria-label={`Sale price of ${product.name}`}
            type="number"
            step="0.01"
            min="0"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            onBlur={savePrice}
            onKeyDown={onEnter}
            className={`w-20 text-right font-medium tabular-nums ${inputClass}`}
          />
        ) : (
          <span className="tabular-nums font-medium">{fmt(product.unit_price)}</span>
        )}
      </td>
      <td data-label="Stock" className="px-3 py-2 text-right max-sm:basis-[calc(50%-0.5rem)] narrow:flex narrow:flex-col narrow:items-start">
        {canEdit ? (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              aria-label={`Take one ${product.name} off stock`}
              onClick={() => handleStock(-1)}
              disabled={pending || product.stock_qty === 0}
              className="rounded border px-1.5 text-xs hover:bg-muted disabled:opacity-30 pointer-coarse:size-11"
            >−</button>
            <input
              aria-label={`Stock of ${product.name}`}
              type="number"
              inputMode="numeric"
              step="1"
              min="0"
              value={stock ?? product.stock_qty}
              onChange={(e) => setStock(e.target.value)}
              onBlur={saveStock}
              onKeyDown={onEnter}
              className={`w-14 text-center tabular-nums ${stockClass} ${inputClass}`}
            />
            <button
              type="button"
              aria-label={`Add one ${product.name} to stock`}
              onClick={() => handleStock(1)}
              disabled={pending}
              className="rounded border px-1.5 text-xs hover:bg-muted disabled:opacity-30 pointer-coarse:size-11"
            >+</button>
          </div>
        ) : (
          <span className={`tabular-nums ${stockClass}`}>{product.stock_qty}</span>
        )}
      </td>
      <td data-label="Reorder at" className="px-3 py-2 text-right max-sm:basis-[calc(50%-0.5rem)] narrow:flex narrow:flex-col narrow:items-start">
        <div className="inline-flex items-center gap-1.5">
          {low && (
            <span className="rounded-full bg-ws-amber-bg px-1.5 py-0.5 text-xs font-medium text-ws-amber dark:bg-amber-950/40 dark:text-amber-400">
              Low
            </span>
          )}
          {canEdit ? (
            <input
              aria-label={`Low stock level for ${product.name}`}
              type="number"
              min="0"
              value={reorder}
              onChange={(e) => setReorder(e.target.value)}
              onBlur={saveReorder}
              onKeyDown={onEnter}
              placeholder="—"
              className={`w-16 text-right tabular-nums ${inputClass}`}
            />
          ) : (
            <span className="tabular-nums text-muted-foreground">{product.reorder_at ?? "—"}</span>
          )}
        </div>
      </td>
      <td className="px-3 py-2 narrow:order-1">
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={`Order ${product.name}`}
            className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs hover:bg-muted pointer-coarse:min-h-11"
          >
            <ShoppingCart className="h-3 w-3" />
            Order
            <ChevronDown className="h-3 w-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {SUPPLIERS.map((s) => (
              <DropdownMenuItem
                key={s.id}
                className="block"
                render={<a href={s.searchUrl(product.sku || product.name)} target="_blank" rel="noopener noreferrer" />}
              >
                {s.name} →
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
      {canEdit && (
        <td className="px-3 py-2 text-right narrow:order-1">
          <button
            type="button"
            onClick={handleDelete}
            disabled={pending}
            className="-my-1 inline-grid size-8 place-items-center text-muted-foreground hover:text-ws-red pointer-coarse:size-11"
            aria-label={`Delete ${product.name}`}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </td>
      )}
    </tr>
  );
}

function AddProductForm({ onDone }: { onDone: () => void }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => createProduct(formData));
      if ("error" in result) setError(result.error);
      else onDone();
    });
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); handleSubmit(new FormData(e.currentTarget)); }} className="rounded-lg border p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div>
        <Label htmlFor="name">Name *</Label>
        <Input id="name" name="name" required disabled={pending} />
      </div>
      <div>
        <Label htmlFor="category">Category *</Label>
        <select id="category" name="category" required disabled={pending} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
          {PRODUCT_CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="sku">SKU</Label>
        <Input id="sku" name="sku" disabled={pending} />
      </div>
      <div>
        <Label htmlFor="supplier">Supplier</Label>
        <Input id="supplier" name="supplier" disabled={pending} />
      </div>
      <div>
        <Label htmlFor="unitPrice">Sell price (£) *</Label>
        <Input id="unitPrice" name="unitPrice" type="number" step="0.01" min="0" required disabled={pending} />
      </div>
      <div>
        <Label htmlFor="costPrice">Cost price (£)</Label>
        <Input id="costPrice" name="costPrice" type="number" step="0.01" min="0" disabled={pending} />
      </div>
      <div>
        <Label htmlFor="stockQty">Stock</Label>
        <Input id="stockQty" name="stockQty" type="number" min="0" defaultValue={0} disabled={pending} />
      </div>
      <div>
        <Label htmlFor="reorderAt">Reorder at</Label>
        <Input id="reorderAt" name="reorderAt" type="number" min="0" placeholder="Low-stock threshold" disabled={pending} />
      </div>
      <div className="sm:col-span-2 flex gap-2">
        <Button type="submit" loading={pending}>Add product</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
      {error && <p role="alert" className="sm:col-span-2 text-sm text-ws-red">{error}</p>}
    </form>
  );
}
