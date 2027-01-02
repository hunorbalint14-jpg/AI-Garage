"use client";

import Link from "next/link";
import { useState } from "react";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { trySave } from "@/lib/try-save";
import { generateInspectionQuote } from "./actions";
import type { CaptureItem } from "./inspection-capture";

// eVHC Phase 4 (#497): "Quote the red & amber items". Staff pick findings and
// confirm the work and a price per line (prefilled from the AI suggestion); one draft
// unified quote is created on the job — review + send happens on the normal
// quote detail page. A live quote locks the panel; a cancelled one releases
// the findings for re-quoting (server-enforced).

const QUOTE_STATUS_LABEL: Record<string, string> = {
  draft: "Draft quote created",
  pending: "Quote with the customer",
  approved: "Quote approved",
  declined: "Quote declined",
  expired: "Quote expired",
};

export function InspectionQuotePanel({
  inspectionId,
  items,
  quote,
  readOnly,
  onQuoted,
}: {
  inspectionId: string;
  items: CaptureItem[];
  quote: { id: string; status: string } | null;
  readOnly: boolean;
  onQuoted: (quoteId: string, itemIds: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [work, setWork] = useState<Map<string, string>>(new Map());
  const [prices, setPrices] = useState<Map<string, string>>(new Map());

  const liveQuote = quote && quote.status !== "cancelled" ? quote : null;
  const eligible = items.filter((i) => (i.rag === "amber" || i.rag === "red") && i.outcome === "none");

  if (liveQuote) {
    return (
      <div className="rounded-lg border px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm">
            <FileText className="h-4 w-4 text-muted-foreground" />
            {QUOTE_STATUS_LABEL[liveQuote.status] ?? `Quote ${liveQuote.status}`}
          </p>
          <Link
            href={`/staff/quotes/${liveQuote.id}`}
            className="text-sm text-muted-foreground underline underline-offset-2"
          >
            Review & send →
          </Link>
        </div>
      </div>
    );
  }

  if (readOnly || eligible.length === 0) return null;

  function openPanel() {
    // Default: everything selected, work and prices seeded from the AI suggestion.
    setSelected(new Set(eligible.map((e) => e.id)));
    setWork(new Map(eligible.map((e) => [e.id, e.suggestedRepair?.trim() || e.label])));
    setPrices(new Map(eligible.map((e) => [e.id, e.suggestedPrice !== null ? e.suggestedPrice.toFixed(2) : ""])));
    setError(null);
    setOpen(true);
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const parsePrice = (id: string) => {
    const n = parseFloat(prices.get(id) ?? "");
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const total = eligible.filter((e) => selected.has(e.id)).reduce((sum, e) => sum + parsePrice(e.id), 0);

  async function handleCreate() {
    const sel = eligible.filter((e) => selected.has(e.id)).map((e) => ({ itemId: e.id, description: work.get(e.id) ?? "", price: parsePrice(e.id) }));
    if (sel.length === 0) return setError("Select at least one finding.");
    const unnamed = eligible.find((e) => selected.has(e.id) && !work.get(e.id)?.trim());
    if (unnamed) return setError(`Say what work "${unnamed.label}" needs.`);
    const unpriced = eligible.find((e) => selected.has(e.id) && !prices.get(e.id)?.trim());
    if (unpriced) return setError(`Enter a price for "${unpriced.label}", or 0 if it's free.`);
    setBusy(true);
    setError(null);
    const res = await trySave(() => generateInspectionQuote(inspectionId, sel));
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setOpen(false);
    onQuoted(res.quoteId, res.quotedItemIds);
  }

  if (!open) {
    return (
      <div className="rounded-lg border px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            {eligible.length} finding{eligible.length === 1 ? "" : "s"} ready to price up.
          </p>
          <Button variant="outline" size="sm" onClick={openPanel}>
            <FileText className="h-3.5 w-3.5" /> Quote the red & amber items
          </Button>
        </div>
      </div>
    );
  }

  return (
    <section className="rounded-lg border">
      <h2 className="border-b px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
        Quote the findings
      </h2>
      <p className="border-b px-4 py-2.5 text-sm text-muted-foreground">
        Say what work each one needs, in a few words. This is the line on the quote and the invoice.
      </p>
      <ul>
        {eligible.map((item) => (
          <li key={item.id} className="border-b px-4 py-3 last:border-b-0">
            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2.5 text-sm leading-snug">
                <input
                  type="checkbox"
                  checked={selected.has(item.id)}
                  onChange={() => toggle(item.id)}
                  className="h-4 w-4 shrink-0 accent-current"
                />
                <span>{item.label}</span>
              </label>
              <span className="flex shrink-0 items-center gap-1 text-sm">
                £
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={prices.get(item.id) ?? ""}
                  onChange={(e) => setPrices((prev) => new Map(prev).set(item.id, e.target.value))}
                  disabled={!selected.has(item.id)}
                  aria-label={`Price for ${item.label}`}
                  className="w-24 rounded-md border bg-transparent px-2 py-1.5 text-right text-base md:text-sm tabular-nums placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                />
              </span>
            </div>
            <input
              type="text"
              maxLength={200}
              value={work.get(item.id) ?? ""}
              onChange={(e) => setWork((prev) => new Map(prev).set(item.id, e.target.value))}
              disabled={!selected.has(item.id)}
              aria-label={`Work for ${item.label}`}
              className="mt-2 w-full rounded-md border bg-transparent px-2 py-1.5 text-base md:text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            />
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="px-4 pt-3 text-sm text-ws-red">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="text-sm tabular-nums text-muted-foreground">
          Subtotal (ex VAT): <span className="font-semibold text-foreground">£{total.toFixed(2)}</span>
        </p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="outline" size="sm" onClick={handleCreate} loading={busy}>
            Create draft quote
          </Button>
        </div>
      </div>
    </section>
  );
}
