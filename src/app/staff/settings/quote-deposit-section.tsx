"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveQuoteDepositPct } from "./quote-deposit-actions";

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

export function QuoteDepositSection({
  initialPct,
  initialMinTotal,
  canManage,
  stripeActive,
}: {
  initialPct: number;
  /** Smallest quote (£ inc VAT) that takes a deposit; null = every quote. */
  initialMinTotal: number | null;
  canManage: boolean;
  stripeActive: boolean;
}) {
  const [pct, setPct] = useState(String(initialPct));
  const [minTotal, setMinTotal] = useState(initialMinTotal === null ? "" : String(initialMinTotal));
  const [pending, startTransition] = useTransition();
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await saveQuoteDepositPct(formData);
      if ("error" in result) setError(result.error);
      else if (result.pct === 0) setInfo("Deposit-on-approval disabled.");
      else setInfo(`Deposit set to ${result.pct}% on ${result.minTotal === null ? "every quote" : `quotes of ${gbp.format(result.minTotal)} or more`}.`);
    });
  }

  return (
    <section className="rounded-lg border p-5 flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">Quote deposit</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Take a card deposit when the customer approves a quote online. Set to <strong>0</strong> to disable, or set a smallest quote so small jobs don&rsquo;t need one. The deposit is charged via your existing Stripe Connect account; items are applied to the job after the deposit clears.
        </p>
      </div>

      {!stripeActive && (
        <p className="text-xs text-ws-amber">
          Connect Stripe above first — deposits won&rsquo;t work without an active card-payments account.
        </p>
      )}

      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="quote-deposit-pct" className="text-xs">Deposit (% of quote total)</Label>
          <Input
            id="quote-deposit-pct"
            name="pct"
            type="number"
            step="0.01"
            min="0"
            max="100"
            value={pct}
            onChange={(e) => setPct(e.target.value)}
            disabled={pending || !canManage}
            className="w-32"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="quote-deposit-min" className="text-xs">Only on quotes from (£ inc VAT)</Label>
          <Input
            id="quote-deposit-min"
            name="min_total"
            type="number"
            step="0.01"
            min="0"
            max="100000"
            placeholder="Every quote"
            value={minTotal}
            onChange={(e) => setMinTotal(e.target.value)}
            disabled={pending || !canManage}
            className="w-44"
          />
        </div>
        <Button type="submit" variant="outline" disabled={!canManage} loading={pending}>
          Save
        </Button>
      </form>

      {!canManage && (
        <p className="text-xs text-muted-foreground">Only owners and admins can change this.</p>
      )}
      {info && <p className="text-sm text-ws-green">{info}</p>}
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </section>
  );
}
