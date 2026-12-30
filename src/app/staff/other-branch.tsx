"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { trySave } from "@/lib/try-save";
import { setActiveLocation } from "./active-location-actions";

/** For a record at another branch the person works at. Its buttons only work from that branch. */
export function OtherBranch({ what, branch, current }: { what: string; branch: { id: string; name: string }; current: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [error, setError] = useState<string | null>(null);

  function open() {
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => setActiveLocation(branch.id));
      if (result.error) setError(result.error);
      else router.refresh();
    });
  }

  return (
    <div className="flex max-w-3xl flex-col items-start gap-3 rounded-lg border bg-card p-6">
      <h1 className="text-xl font-bold">This {what} belongs to {branch.name}</h1>
      <p className="text-sm text-muted-foreground">
        You&apos;re working at {current}. Switch branch to open it.
      </p>
      <Button onClick={open} loading={pending}>Switch to {branch.name}</Button>
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </div>
  );
}
