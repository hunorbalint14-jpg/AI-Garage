"use client";

import { useState, useTransition } from "react";
import { notSent } from "@/lib/send-outcome";
import { sendReminder } from "../actions";
import { Button } from "@/components/ui/button";
import { trySave } from "@/lib/try-save";

type Props = {
  vehicleId: string;
  reminderType: "mot" | "service";
  disabled?: boolean;
};

export function ReminderButton({ vehicleId, reminderType, disabled }: Props) {
  const [pending, startTransition] = useTransition();
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleClick() {
    setSent(null);
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => sendReminder(vehicleId, reminderType));
      if ("error" in result) {
        setError(result.error);
      } else {
        setSent(`Sent by ${result.channels.join(" + ")}.`);
        if (result.failed.length > 0) setError(notSent(result.failed));
      }
    });
  }

  const label = reminderType === "mot" ? "MOT" : "service";

  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        className="pointer-coarse:min-h-11"
        type="button"
        size="xs"
        variant="outline"
        disabled={disabled}
        loading={pending}
        onClick={handleClick}
      >
        {`Send ${label} reminder`}
      </Button>
      {sent && <span role="status" className="text-xs text-ws-green">{sent}</span>}
      {error && <span role="alert" className="text-xs text-ws-red">{error}</span>}
    </div>
  );
}
