"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { sendManualReminder } from "./actions";

// One-click Remind on pending quote rows (UX review §1f): fires the
// existing manual-reminder action over email. The quote detail page keeps
// the full channel picker for anything fancier.
export function RemindButton({ quoteId }: { quoteId: string }) {
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<"idle" | "sent" | "error">("idle");

  function run() {
    startTransition(async () => {
      const result = await sendManualReminder({ quoteId, channels: ["email"] });
      setState("error" in result ? "error" : "sent");
    });
  }

  if (state === "sent") {
    return <span className="font-mono text-xs font-semibold text-ws-green">Sent ✓</span>;
  }
  return (
    <Button type="button" size="xs" variant={state === "error" ? "destructive" : "outline"} onClick={run} disabled={pending}>
      {pending ? "Sending…" : state === "error" ? "Failed, try again" : "Remind"}
    </Button>
  );
}
