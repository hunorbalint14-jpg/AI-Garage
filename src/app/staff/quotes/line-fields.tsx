"use client";

import { Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { NoVatCheckbox } from "@/components/staff/no-vat-checkbox";
import { computeTotals } from "@/lib/quote-service-shared";

export type LineDraft = {
  description: string;
  type: "part" | "labour" | "other";
  quantity: string;
  unit_price: string;
  no_vat?: boolean;
};

export const inputClass =
  "w-full rounded-md border border-black/20 dark:border-white/25 bg-transparent px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted-foreground";

function formatGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

/** One quote line: stacked on a phone, one row on a wider screen. */
export function LineFields({
  item,
  number,
  onChange,
  onRemove,
  vatRegistered,
  disabled,
}: {
  item: LineDraft;
  /** Its place in the list from 1, for screen readers. */
  number: number;
  onChange: (patch: Partial<LineDraft>) => void;
  /** Left out for the only line. */
  onRemove?: () => void;
  vatRegistered: boolean;
  disabled: boolean;
}) {
  return (
    <div role="group" aria-label={`Item ${number}`} className="flex flex-col gap-2">
      <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_110px_80px_125px_auto]">
        <label className={`${labelClass} col-span-2 sm:col-span-1`}>
          Description
          <Input
            value={item.description}
            onChange={(e) => onChange({ description: e.target.value })}
            required
            disabled={disabled}
            className="text-foreground"
          />
        </label>
        <label className={labelClass}>
          Type
          <select
            value={item.type}
            onChange={(e) => onChange({ type: e.target.value as LineDraft["type"] })}
            disabled={disabled}
            className={`${inputClass} text-foreground`}
          >
            <option value="part">Part</option>
            <option value="labour">Labour</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label className={labelClass}>
          {item.type === "labour" ? "Hours" : "Quantity"}
          <Input
            type="number"
            step="any"
            min="0.01"
            value={item.quantity}
            onChange={(e) => onChange({ quantity: e.target.value })}
            required
            disabled={disabled}
            className="text-foreground"
          />
        </label>
        <label className={labelClass}>
          {item.type === "labour" ? "Price per hour (£)" : "Price each (£)"}
          <Input
            type="number"
            step="0.01"
            min="0"
            value={item.unit_price}
            onChange={(e) => onChange({ unit_price: e.target.value })}
            onFocus={(e) => {
              if (Number(item.unit_price) === 0) {
                onChange({ unit_price: "" });
                e.currentTarget.select();
              }
            }}
            onBlur={() => {
              if (item.unit_price === "") onChange({ unit_price: "0" });
            }}
            disabled={disabled}
            className="text-foreground"
          />
        </label>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            className="flex h-9 w-9 items-center justify-center justify-self-end rounded-md text-muted-foreground hover:bg-muted hover:text-ws-red disabled:opacity-30"
            aria-label={`Remove item ${number}`}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
      {vatRegistered && (
        <NoVatCheckbox checked={!!item.no_vat} onChange={(no_vat) => onChange({ no_vat })} disabled={disabled} />
      )}
    </div>
  );
}

/** What the customer will pay, with the same sums the server does when it saves. */
export const quoteTotals = (items: LineDraft[], vatRate: number) =>
  computeTotals(
    items.map((it) => ({
      quantity: parseFloat(it.quantity) || 0,
      unit_price: parseFloat(it.unit_price) || 0,
      no_vat: it.no_vat,
    })),
    vatRate,
  );

export function QuoteTotals({ items, vatRate }: { items: LineDraft[]; vatRate: number }) {
  const { subtotal, vat, total } = quoteTotals(items, vatRate);
  return (
    <div className="mt-2 rounded-md border bg-muted/20 p-3 text-sm">
      {vatRate > 0 && (
        <>
          <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span className="tabular-nums">{formatGBP(subtotal)}</span></div>
          <div className="mb-1 flex justify-between border-b pb-1"><span className="text-muted-foreground">VAT ({vatRate}%)</span><span className="tabular-nums">{formatGBP(vat)}</span></div>
        </>
      )}
      <div className="flex justify-between font-semibold"><span>Total</span><span className="tabular-nums">{formatGBP(total)}</span></div>
    </div>
  );
}
