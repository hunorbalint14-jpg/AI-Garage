"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { trySave } from "@/lib/try-save";
import { setJobOdometer } from "../actions";

// Visit odometer (#596). Prompt-but-allow: amber nag while empty, one number
// box, no walls — this reading anchors the tyre-care mileage estimate.

export function OdometerSection({
  jobId,
  initialMiles,
}: {
  jobId: string;
  initialMiles: number | null;
}) {
  const [saved, setSaved] = useState(initialMiles);
  const [value, setValue] = useState(initialMiles === null ? "" : String(initialMiles));
  const [editing, setEditing] = useState(initialMiles === null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleSave() {
    setError(null);
    const trimmed = value.trim();
    const miles = trimmed === "" ? null : parseInt(trimmed, 10);
    if (trimmed !== "" && (!Number.isInteger(miles) || miles! < 0)) {
      setError("Enter the mileage as a whole number.");
      return;
    }
    startTransition(async () => {
      const result = await trySave(() => setJobOdometer(jobId, miles));
      if ("error" in result) {
        setError(result.error);
      } else {
        setSaved(miles);
        setEditing(false);
      }
    });
  }

  return (
    <section className="rounded-lg border p-4 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
            Odometer this visit
          </h2>
          {saved !== null && !editing ? (
            <p className="mt-1 text-sm">{saved.toLocaleString("en-GB")} miles</p>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              Service and tyre reminders are timed from this.
            </p>
          )}
        </div>
        {editing ? (
          <div className="flex items-center gap-2">
            <input
              aria-label="Mileage"
              type="number"
              inputMode="numeric"
              min="0"
              max="1500000"
              step="1"
              placeholder="e.g. 45210"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              disabled={pending}
              className="w-32 rounded-md border border-black/20 bg-transparent px-2 py-1 text-base md:text-sm focus:outline-none focus:ring-1 focus:ring-ring dark:border-white/25 pointer-coarse:min-h-11"
            />
            <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-11" onClick={handleSave} loading={pending}>
              Save
            </Button>
          </div>
        ) : (
          <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => setEditing(true)} aria-label="Edit mileage">
            Edit
          </Button>
        )}
      </div>

      {saved === null && !pending && (
        <p className="rounded-md border border-ws-amber-border bg-ws-amber-bg px-3 py-2 text-xs text-ws-amber">
          No mileage recorded for this visit yet. Read it while the car is in the bay.
        </p>
      )}
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </section>
  );
}
