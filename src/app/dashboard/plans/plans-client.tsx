"use client";

import { useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { subscribeToPlan, cancelSubscriptionWithRefund } from "./actions";
import { useConfirm } from "@/components/confirm-provider";
import type { PlanInterval } from "@/lib/service-plans";
import { onBrandColor } from "@/lib/brand-color";
import { trySave } from "@/lib/try-save";

export function SubscribeButtons({
  planId,
  orgColor,
  monthly,
  annual,
}: {
  planId: string;
  orgColor: string;
  monthly: string | null;
  annual: string | null;
}) {
  const [pending, start] = useTransition();
  const [picked, setPicked] = useState<PlanInterval | null>(null);
  const [error, setError] = useState<string | null>(null);

  function go(interval: PlanInterval) {
    setPicked(interval);
    setError(null);
    start(async () => {
      const res = await trySave(() => subscribeToPlan(planId, interval));
      if ("error" in res) setError(res.error);
      else window.location.href = res.url;
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {monthly && (
          <button
            onClick={() => go("month")}
            disabled={pending}
            className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
            style={{ backgroundColor: orgColor, color: onBrandColor(orgColor) }}
          >
            {pending && picked === "month" && <AigSpinner />}
            {`Subscribe and pay ${monthly} a month`}
          </button>
        )}
        {annual && (
          <button
            onClick={() => go("year")}
            disabled={pending}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-60"
          >
            {pending && picked === "year" && <AigSpinner />}
            {`Subscribe and pay ${annual} a year`}
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </div>
  );
}

export function CancelButton({ subscriptionId }: { subscriptionId: string }) {
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ refundedPence: number } | null>(null);

  async function go() {
    const ok = await confirm({
      title: "Cancel this plan now?",
      description:
        "We'll refund any unspent balance — what you've paid, minus any services already taken (charged at the normal price).",
      confirmLabel: "Cancel plan",
      cancelLabel: "Keep plan",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    start(async () => {
      const res = await trySave(() => cancelSubscriptionWithRefund(subscriptionId));
      if ("error" in res) setError(res.error);
      else setDone({ refundedPence: res.refundedPence });
    });
  }

  if (done) {
    const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(done.refundedPence / 100);
    return (
      <p role="status" className="shrink-0 text-sm text-gray-400">
        Cancelled.{done.refundedPence > 0 ? ` Refund of ${gbp} on its way.` : ""}
      </p>
    );
  }

  return (
    <div className="shrink-0 text-right">
      <button
        onClick={go}
        disabled={pending}
        className="inline-flex items-center gap-1 py-1.5 text-sm text-gray-400 underline transition-colors hover:text-white disabled:opacity-60"
      >
        {pending && <AigSpinner />}
        Cancel plan
      </button>
      {error && <p role="alert" className="mt-1 text-sm text-red-400">{error}</p>}
    </div>
  );
}
