"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";
import { saveWorkAuthSettings } from "./work-auth-actions";
import { SaveResult, SettingsCard } from "./settings-card";

export function WorkAuthSection({
  initialTerms,
  initialThresholdPct,
  canManage,
}: {
  initialTerms: string | null;
  initialThresholdPct: number;
  canManage: boolean;
}) {
  const [terms, setTerms] = useState(initialTerms ?? "");
  const [pct, setPct] = useState(String(initialThresholdPct));
  const [pending, startTransition] = useTransition();
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await trySave(() => saveWorkAuthSettings(formData));
      if ("error" in result) setError(result.error);
      else setInfo("Saved.");
    });
  }

  return (
    <SettingsCard id="work-authorisation" title="Work authorisation" onEdit={() => setInfo(null)}>
      <p className="text-sm text-muted-foreground">
        The terms a customer sees when they agree to work, in person or by link, and how far a job can go over the
        agreed total before staff are told to ask again. Each agreement keeps its own copy of the terms, so changing
        them here never changes past ones.
      </p>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="work-auth-terms" className="text-xs">Authorisation terms</Label>
          <textarea
            id="work-auth-terms"
            name="terms"
            value={terms}
            onChange={(e) => setTerms(e.target.value)}
            rows={5}
            maxLength={10_000}
            disabled={pending || !canManage}
            placeholder="e.g. Work is carried out under our standard repair terms. Estimates may vary for unforeseen items; we will contact you before exceeding the authorised amount…"
            className="w-full rounded-md border bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
          />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="work-auth-threshold" className="text-xs">How far over before staff are warned (%)</Label>
            <Input
              id="work-auth-threshold"
              name="thresholdPct"
              type="number"
              step="0.5"
              min="0"
              max="100"
              value={pct}
              onChange={(e) => setPct(e.target.value)}
              disabled={pending || !canManage}
              className="w-32"
            />
          </div>
          <Button type="submit" variant="outline" disabled={!canManage} loading={pending}>
            Save
          </Button>
        </div>
      </form>

      {!canManage && <p className="text-xs text-muted-foreground">Only owners and admins can change this.</p>}
      <SaveResult info={info} error={error} />
    </SettingsCard>
  );
}
