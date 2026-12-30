"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";
import { saveQuoteValidityDays } from "./quote-validity-actions";
import { SaveResult, SettingsCard } from "./settings-card";

export function QuoteValiditySection({
  initialDays,
  canManage,
}: {
  initialDays: number;
  canManage: boolean;
}) {
  const [days, setDays] = useState(String(initialDays));
  const [pending, startTransition] = useTransition();
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await trySave(() => saveQuoteValidityDays(formData));
      if ("error" in result) setError(result.error);
      else setInfo(`Saved. New quotes stay open for ${result.days} days.`);
    });
  }

  return (
    <SettingsCard id="quote-validity" title="Quote validity" onEdit={() => setInfo(null)}>
      <p className="text-sm text-muted-foreground">
        How long a new quote stays open for the customer to approve. UK standard is <strong>30 days</strong>; you can change it on any quote while you write it.
      </p>

      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="quote-validity-days" className="text-xs">Days a quote stays open</Label>
          <Input
            id="quote-validity-days"
            name="days"
            type="number"
            min="1"
            max="365"
            value={days}
            onChange={(e) => setDays(e.target.value)}
            disabled={pending || !canManage}
            className="w-32"
          />
        </div>
        <Button type="submit" variant="outline" disabled={!canManage} loading={pending}>Save</Button>
      </form>

      {!canManage && (
        <p className="text-xs text-muted-foreground">Only owners and admins can change this.</p>
      )}
      <SaveResult info={info} error={error} />
    </SettingsCard>
  );
}
