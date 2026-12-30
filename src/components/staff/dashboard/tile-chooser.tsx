"use client";

import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { DASHBOARD_TILES } from "@/lib/dashboard";
import { saveDashboardTiles } from "@/app/staff/dashboard-tiles-actions";
import { trySave } from "@/lib/try-save";

/** Owner and admins only: picks the dashboard tiles for the whole garage. Sits in a wrapping flex row; the form takes its own line. */
export function TileChooser({ hidden }: { hidden: string[] }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  function close() {
    setError(null);
    setOpen(false);
    toggle.current?.focus();
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await trySave(() => saveDashboardTiles(formData));
      if ("error" in result) setError(result.error);
      else close();
    });
  }

  return (
    <>
      <Button
        ref={toggle}
        type="button"
        variant="outline"
        aria-expanded={open}
        aria-controls="tile-chooser"
        onClick={() => (open ? close() : setOpen(true))}
        className="pointer-coarse:h-11"
      >
        Choose tiles
      </Button>
      {open && (
        <form id="tile-chooser" onSubmit={handleSubmit} className="w-full rounded-md border border-border bg-card p-[22px]">
          <fieldset disabled={pending}>
            <legend className="text-base font-semibold text-foreground">Tiles on the dashboard</legend>
            <p className="mt-1 mb-3 text-sm text-muted-foreground">
              This changes the dashboard for everyone at every branch. Staff still only see tiles their role allows.
            </p>
            <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
              {DASHBOARD_TILES.map((t) => (
                <label key={t.key} className="flex items-start gap-2.5 py-2 text-sm text-foreground pointer-coarse:min-h-11">
                  <input type="checkbox" name="tile" value={t.key} defaultChecked={!hidden.includes(t.key)} className="mt-0.5 size-4" />
                  <span>
                    {t.label}
                    {"note" in t && <span className="block text-xs text-muted-foreground">{t.note}</span>}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button type="submit" variant="outline" loading={pending} className="pointer-coarse:h-11">
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={close} disabled={pending} className="pointer-coarse:h-11">
              Cancel
            </Button>
            {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
          </div>
        </form>
      )}
    </>
  );
}
