"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { TopupKind } from "@/lib/ai-topups";
import { trySave } from "@/lib/try-save";
import { startTenantCheckout, startAiTopupCheckout, openBillingPortal } from "./actions";

export function UpgradeButtons({ tier, name, main = false }: { tier: "pro" | "growth"; name: string; main?: boolean }) {
  const [pending, start] = useTransition();
  const [chosen, setChosen] = useState<"month" | "year" | null>(null);
  const [error, setError] = useState<string | null>(null);

  function go(interval: "month" | "year") {
    setError(null);
    setChosen(interval);
    start(async () => {
      const res = await trySave(() => startTenantCheckout(tier, interval));
      if ("error" in res) setError(res.error);
      else window.location.href = res.url;
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button variant={main ? "default" : "outline"} onClick={() => go("month")} loading={pending && chosen === "month"} disabled={pending} aria-label={`Pay monthly for ${name}`}>
          Pay monthly
        </Button>
        <Button variant="outline" onClick={() => go("year")} loading={pending && chosen === "year"} disabled={pending} aria-label={`Pay yearly for ${name}`}>
          Pay yearly
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </div>
  );
}

export function TopupButton({ kind, label }: { kind: TopupKind; label: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function go() {
    setError(null);
    start(async () => {
      const res = await trySave(() => startAiTopupCheckout(kind));
      if ("error" in res) setError(res.error);
      else window.location.href = res.url;
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <Button variant="outline" className="self-start" onClick={go} loading={pending}>
        {label}
      </Button>
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </div>
  );
}

export function ManageBillingButton() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function go() {
    setError(null);
    start(async () => {
      const res = await trySave(() => openBillingPortal());
      if ("error" in res) setError(res.error);
      else window.location.href = res.url;
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <Button variant="outline" onClick={go} loading={pending}>
        Manage billing
      </Button>
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </div>
  );
}
