"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { trySave } from "@/lib/try-save";
import { dismissDeferred, recoverDeferred, reopenDeferred } from "./actions";

// Row lifecycle actions for the deferred-work pipeline (#498 PR 4).
// Dismiss expands an inline reason input; recover/reopen are one tap.

export function DeferredRowActions({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<{ error: string } | { success: true }>) {
    setBusy(true);
    setError(null);
    const res = await trySave(fn);
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setDismissing(false);
    setReason("");
    router.refresh();
  }

  if (status !== "open") {
    return (
      <div className="flex flex-col items-end gap-1">
        <Button variant="outline" size="sm" onClick={() => run(() => reopenDeferred(id))} loading={busy}>
          Reopen
        </Button>
        {error && <p role="alert" className="text-xs text-ws-red">{error}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      {dismissing ? (
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <label htmlFor={`reason-${id}`} className="w-full text-left text-xs text-muted-foreground">
            Reason (optional)
          </label>
          <input
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && run(() => dismissDeferred(id, reason))}
            id={`reason-${id}`}
            className="w-40 rounded-md border bg-transparent px-2 py-1 text-base md:text-xs pointer-coarse:min-h-11 placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            disabled={busy}
          />
          <Button size="sm" variant="outline" onClick={() => run(() => dismissDeferred(id, reason))} loading={busy}>
            Dismiss
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDismissing(false)} disabled={busy}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="flex gap-1.5">
          <Button variant="outline" size="sm" onClick={() => run(() => recoverDeferred(id))} loading={busy}>
            Mark recovered
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setDismissing(true)} disabled={busy}>
            Dismiss
          </Button>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-ws-red">{error}</p>}
    </div>
  );
}
