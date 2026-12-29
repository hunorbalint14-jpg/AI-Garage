"use client";

import { useState, useTransition } from "react";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";
import { removeJobItem, updateJobItem } from "../actions";

const fmt = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

// On a phone each item is two lines: what it is and its total, then the sums.
const ROW = "grid grid-cols-[auto_auto_1fr_auto] items-center gap-x-2 gap-y-2 border-t px-4 py-3 sm:table-row";

export function ItemRow({
  jobId,
  itemId,
  description,
  type,
  initialQuantity,
  initialUnitPrice,
  editable,
}: {
  jobId: string;
  itemId: string;
  description: string;
  type: string;
  initialQuantity: number;
  initialUnitPrice: number;
  editable: boolean;
}) {
  const [qty, setQty] = useState(String(initialQuantity));
  const [price, setPrice] = useState(String(initialUnitPrice));
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function save() {
    setError(null);
    if (!qty.trim() || !price.trim()) return setError("Enter a quantity and a price. Use 0 if it's free.");
    const nextQty = Number(qty);
    const nextPrice = Number(price);
    if (nextQty === initialQuantity && nextPrice === initialUnitPrice) return;
    setSaved(false);
    startTransition(async () => {
      const result = await trySave(() => updateJobItem(jobId, itemId, nextQty, nextPrice));
      if ("error" in result) {
        setError(result.error);
        setQty(String(initialQuantity));
        setPrice(String(initialUnitPrice));
      } else {
        setSaved(true);
        setTimeout(() => setSaved(false), 1500);
      }
    });
  }

  async function remove() {
    const ok = await confirm({ title: `Remove ${description}?`, confirmLabel: "Remove item", destructive: true });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => removeJobItem(jobId, itemId));
      if ("error" in result) setError(result.error);
    });
  }

  const total = Number(qty) * Number(price);

  if (!editable) {
    return (
      <tr className={ROW}>
        <td className="col-span-3 sm:px-4 sm:py-2">{description}</td>
        <td className="col-start-3 row-start-2 capitalize text-muted-foreground sm:px-4 sm:py-2">{type}</td>
        <td className="row-start-2 tabular-nums sm:px-4 sm:py-2 sm:text-right">
          {qty}
          <span className="sm:hidden"> ×</span>
        </td>
        <td className="row-start-2 tabular-nums sm:px-4 sm:py-2 sm:text-right">{fmt(Number(price))}</td>
        <td className="col-start-4 row-start-1 text-right tabular-nums font-medium sm:px-4 sm:py-2">{fmt(total)}</td>
      </tr>
    );
  }

  return (
    <>
    <tr className={ROW}>
      <td className="col-span-3 sm:px-4 sm:py-2">{description}</td>
      <td className="col-start-3 row-start-2 text-xs capitalize text-muted-foreground sm:px-4 sm:py-2 sm:text-sm">{type}</td>
      <td className="row-start-2 whitespace-nowrap sm:px-4 sm:py-2 sm:text-right">
        <input
          aria-label={`Quantity of ${description}`}
          type="number"
          step="0.25"
          min="0"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          onBlur={save}
          disabled={pending}
          className="w-16 rounded border bg-background px-2 py-1 text-right text-base tabular-nums disabled:opacity-50 md:text-sm pointer-coarse:min-h-11 sm:w-20"
        />
        <span className="ml-2 text-muted-foreground sm:hidden">× £</span>
      </td>
      <td className="row-start-2 sm:px-4 sm:py-2 sm:text-right">
        <input
          aria-label={`Unit price of ${description}, in pounds`}
          type="number"
          step="0.01"
          min="0"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          onBlur={save}
          disabled={pending}
          className="w-24 rounded border bg-background px-2 py-1 text-right text-base tabular-nums disabled:opacity-50 md:text-sm pointer-coarse:min-h-11"
        />
      </td>
      <td className="col-start-4 row-start-1 text-right tabular-nums font-medium sm:px-4 sm:py-2">
        {fmt(total)}
        {saved && <span role="status" className="ml-1 text-xs text-ws-green">Saved</span>}
      </td>
      <td className="col-start-4 row-start-2 text-right sm:px-4 sm:py-2">
        <button
          type="button"
          aria-label={`Remove ${description}`}
          onClick={remove}
          disabled={pending}
          className="text-xs text-ws-red underline pointer-coarse:min-h-11 pointer-coarse:px-1"
        >
          Remove
        </button>
      </td>
    </tr>
    {error && (
      <tr className="block sm:table-row">
        <td colSpan={6} className="block px-4 pb-3 text-sm text-ws-red sm:table-cell">
          <p role="alert">{error}</p>
        </td>
      </tr>
    )}
    </>
  );
}
