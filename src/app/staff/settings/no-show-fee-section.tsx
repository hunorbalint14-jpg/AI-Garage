"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";
import { saveNoShowFee } from "./no-show-fee-actions";
import { SaveResult, SettingsCard } from "./settings-card";

export function NoShowFeeSection({
  initialFeePence,
  canManage,
  stripeActive,
}: {
  initialFeePence: number;
  canManage: boolean;
  stripeActive: boolean;
}) {
  const [fee, setFee] = useState(String(initialFeePence / 100));
  const [pending, startTransition] = useTransition();
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await trySave(() => saveNoShowFee(formData));
      if ("error" in result) setError(result.error);
      else
        setInfo(
          result.feePence === 0
            ? "No-show fee is off."
            : `No-show fee set to £${(result.feePence / 100).toFixed(2)}.`,
        );
    });
  }

  return (
    <SettingsCard id="no-show" title="No-show protection" onEdit={() => setInfo(null)}>
      <p className="text-sm text-muted-foreground">
        When set, customers booking unpaid appointments are asked to save a card (nothing is
        charged at booking). If they don&apos;t turn up, you can charge this fee from the booking
        page — always your call, never automatic. Set it to <strong>0</strong> to turn it off.
      </p>

      {!stripeActive && (
        <p className="text-xs text-ws-amber">
          Connect Stripe in Card payments first. Saving a card needs it.
        </p>
      )}

      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="no-show-fee" className="text-xs">No-show fee (£)</Label>
          <Input
            id="no-show-fee"
            name="fee"
            type="number"
            step="0.50"
            min="0"
            max="100"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            disabled={pending || !canManage}
            className="w-32"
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
