"use client";

import { useState, useTransition } from "react";
import { addLocation } from "./actions";
import { openBranchSetup } from "@/components/staff/setup-copilot/open-branch-setup";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";

/** `guidedSetup`: the owner can have the copilot walk them through the new branch. */
export function AddLocationForm({ guidedSetup = false }: { guidedSetup?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; name: string } | null>(null);

  const confirm = useConfirm();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    setError(null);
    startTransition(async () => {
      let result = await trySave(() => addLocation(formData));
      // Growth beyond the included sites (#461): show the price, then
      // re-submit with the confirmation flag.
      if ("overageConfirmRequired" in result) {
        const price = `£${Math.round(result.pricePence / 100)}`;
        const ok = await confirm({
          title: `Add this branch for ${price} a month?`,
          description: `Your Growth plan includes ${result.included} branches. Each one after that adds ${price} a month to your bill, starting today. To close a branch later, contact AI Garage support. The charge stops once it is removed.`,
          confirmLabel: `Add for ${price} a month`,
        });
        if (!ok) return;
        formData.set("confirm_overage", "true");
        result = await trySave(() => addLocation(formData));
      }
      if ("error" in result) {
        setError(result.error);
      } else if ("success" in result) {
        setDone({ id: result.id, name: result.name });
        setOpen(false);
      }
    });
  }

  if (done) {
    return (
      <div className="rounded-md border border-ws-green-border bg-ws-green-bg p-3 text-sm text-ws-green">
        <strong role="status">{done.name} added.</strong>{" "}
        {guidedSetup
          ? "Next, set its address, hours, bays and price list."
          : "Choose it from the branch menu to work in it."}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {guidedSetup && (
            <Button
              type="button"
              size="sm"
              loading={pending}
              onClick={() =>
                startTransition(async () => {
                  const res = await openBranchSetup(done.id);
                  if (res.error) setError(res.error);
                })
              }
            >
              Set up {done.name}
            </Button>
          )}
          <button type="button" className="underline" onClick={() => setDone(null)}>
            Add another
          </button>
        </div>
        {error && <p role="alert" className="mt-2 text-ws-red">{error}</p>}
      </div>
    );
  }

  if (!open) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => setOpen(true)}
      >
        + Add a branch
      </Button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3 rounded-lg border p-4">
      <p className="text-sm font-medium">New branch</p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="locName">Branch name</Label>
        <Input id="locName" name="name" placeholder="Bristol Branch" required autoFocus />
        <p className="text-xs text-muted-foreground">
          Add the branch&apos;s postal address afterwards in the list above.
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={pending}>
          Add branch
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => { setOpen(false); setError(null); }}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
