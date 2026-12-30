"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-provider";
import { channelWords } from "@/lib/quote-service-shared";
import { trySave } from "@/lib/try-save";
import { sendManualReminder, type QuoteNotifyChannel } from "./actions";

// Remind on a pending quote's row. The quote's own page has a choice of email, text and WhatsApp.
export function RemindButton({
  quoteId,
  name,
  title,
  channels,
}: {
  quoteId: string;
  name: string;
  title: string | null;
  channels: QuoteNotifyChannel[];
}) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    const ok = await confirm({
      title: `Remind ${name}?`,
      description: `They get the link to ${title ? `"${title}"` : "this quote"} again now by ${channelWords(channels)}.`,
      confirmLabel: "Send reminder",
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => sendManualReminder({ quoteId, channels }));
      if ("error" in result) setError(result.error);
      else setSent(true);
    });
  }

  if (sent) return <span role="status" className="text-xs font-semibold text-ws-green">Reminder sent</span>;
  return (
    <>
      <Button type="button" size="xs" variant="outline" onClick={run} loading={pending}>
        Remind
      </Button>
      {error && <p role="alert" className="mt-1 text-xs text-ws-red">{error}</p>}
    </>
  );
}
