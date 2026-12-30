"use client";

import { useState, useTransition } from "react";
import { markPlanBenefitsStartNow } from "./plan-invite-actions";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";

// Staff override for the §3.1 onboarding gate: bring a membership's
// benefits_start_at forward to now (use when the customer was enrolled right
// after a service + MOT). Covered draws stay gated by funding.
export function StartBenefitsNowButton({ subscriptionId }: { subscriptionId: string }) {
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (done) return <p className="text-xs text-ws-green">Benefits have started. They pay out once enough plan payments are in.</p>;

  async function go() {
    const ok = await confirm({
      title: "Start plan benefits now?",
      description: "Only do this if they joined straight after a full service and MOT. Benefits still only pay out once enough plan payments are in.",
      confirmLabel: "Start benefits",
    });
    if (!ok) return;
    setError(null);
    start(async () => {
      const res = await trySave(() => markPlanBenefitsStartNow(subscriptionId));
      if ("error" in res) setError(res.error);
      else setDone(true);
    });
  }

  return (
    <div>
      <button
        onClick={go}
        disabled={pending}
        className="text-xs font-medium text-ws-blue underline transition-colors hover:text-ws-text disabled:opacity-60 pointer-coarse:min-h-11"
      >
        {pending ? "Starting…" : "Start benefits now"}
      </button>
      {error && <p role="alert" className="mt-1 text-xs text-ws-red">{error}</p>}
    </div>
  );
}
