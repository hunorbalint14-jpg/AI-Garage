"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";
import { saveQuoteDepositPct } from "./quote-deposit-actions";
import { SaveResult, SettingsCard } from "./settings-card";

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
      const result = await trySave(() => saveQuoteDepositPct(formData));
      if ("error" in result) setError(result.error);
      else if (result.pct === 0) setInfo("Deposits are off.");
      else setInfo(`Deposit set to ${result.pct}% on ${result.minTotal === null ? "every quote" : `quotes of ${gbp.format(result.minTotal)} or more`}.`);
    });
  }

  return (
    <SettingsCard id="quote-deposit" title="Quote deposit" onEdit={() => setInfo(null)}>
      <p className="text-sm text-muted-foreground">
        Take a card deposit when the customer approves a quote online. Set it to <strong>0</strong> for no deposit, or set a smallest quote so small jobs don&rsquo;t need one. The deposit is taken through your Stripe account, and the work is added to the job once it&rsquo;s paid.
      </p>

      {!stripeActive && (
        <p className="text-xs text-ws-amber">
          Connect Stripe in Card payments first. Deposits need it.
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
      <SaveResult info={info} error={error} />
    </SettingsCard>
  );
}
