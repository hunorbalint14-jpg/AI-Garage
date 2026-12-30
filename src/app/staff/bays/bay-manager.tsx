"use client";

import { useState, useTransition } from "react";
import { createBay, deleteBay, updateBay } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";

type Bay = { id: string; name: string; description: string | null; sort_order: number };

export function BayManager({ bays }: { bays: Bay[] }) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    const form = e.currentTarget;
    startTransition(async () => {
      const result = await trySave(() => createBay(formData));
      if ("error" in result) setError(result.error);
      else form.reset();
    });
  }

  function handleUpdate(e: React.FormEvent<HTMLFormElement>, bayId: string) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await trySave(() => updateBay(bayId, formData));
      if ("error" in result) setError(result.error);
      else setEditingId(null);
    });
  }

  async function handleDelete(bayId: string, name: string) {
    const ok = await confirm({
      title: `Delete bay "${name}"?`,
      description: "Bookings assigned to it become unassigned.",
      confirmLabel: "Delete bay",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => deleteBay(bayId));
      if ("error" in result) setError(result.error);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {bays.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          No bays yet. Add your first one below to enable the bay schedule on the dashboard.
        </div>
      ) : (
        <div className="rounded-lg border overflow-hidden">
          {bays.map((bay, i) => (
            <div
              key={bay.id}
              className={`flex items-center justify-between px-4 py-3 gap-4 ${i > 0 ? "border-t" : ""}`}
            >
              {editingId === bay.id ? (
                <form onSubmit={(e) => handleUpdate(e, bay.id)} className="flex flex-1 flex-wrap items-center gap-2">
                  <Input name="name" aria-label="Name" defaultValue={bay.name} required autoFocus disabled={pending} className="min-w-32 flex-1" />
                  <Input name="description" aria-label="Description (optional)" defaultValue={bay.description ?? ""} disabled={pending} className="min-w-32 flex-1" />
                  <Button type="submit" variant="outline" size="sm" loading={pending}>
                    Save
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEditingId(null)} disabled={pending}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{bay.name}</p>
                  {bay.description && (
                    <p className="text-xs text-muted-foreground">{bay.description}</p>
                  )}
                </div>
                <Button variant="outline" size="xs" onClick={() => setEditingId(bay.id)} disabled={pending}>
                  Edit<span className="sr-only"> {bay.name}</span>
                </Button>
                <Button
                  variant="destructive"
                  size="xs"
                  onClick={() => handleDelete(bay.id, bay.name)}
                  disabled={pending}
                >
                  Remove<span className="sr-only"> {bay.name}</span>
                </Button>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}

      <form onSubmit={handleCreate} className="rounded-lg border p-4 flex flex-col gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
          Add bay
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bay-name">Name</Label>
            <Input
              id="bay-name"
              name="name"
              placeholder="Bay 1 · Lift"
              required
              disabled={pending}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bay-desc">Description (optional)</Label>
            <Input
              id="bay-desc"
              name="description"
              placeholder="e.g. 4-post lift, MOT bay"
              disabled={pending}
            />
          </div>
        </div>
        <div>
          <Button type="submit" size="sm" loading={pending}>
            Add bay
          </Button>
        </div>
      </form>
    </div>
  );
}
