"use client";

import { useState, useTransition } from "react";
import { acceptDpa } from "./actions";
import { Button } from "@/components/ui/button";
import { trySave } from "@/lib/try-save";

export function AcceptForm() {
  const [checked, setChecked] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleAccept() {
    if (!checked) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => acceptDpa());
      if (result && "error" in result) setError(result.error);
      else window.location.assign("/staff");
    });
  }

  return (
    <div className="mt-6 flex flex-col gap-3">
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border"
        />
        <span>
          I confirm I have authority to bind the garage business and accept the Data Processing Agreement
          on its behalf. I understand my user identity and the time of acceptance will be recorded.
        </span>
      </label>

      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}

      <div className="flex gap-2">
        <Button onClick={handleAccept} disabled={!checked} loading={pending}>
          Accept and continue
        </Button>
      </div>
    </div>
  );
}
