"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { trySave } from "@/lib/try-save";
import {
  startStripeConnect,
  refreshStripeAccountStatus,
  openStripeDashboard,
} from "./payments-actions";
import { SaveResult, SettingsCard } from "./settings-card";

type Props = {
  hasStripeAccount: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  canManage: boolean;
};

export function PaymentsSection({
  hasStripeAccount,
  chargesEnabled,
  payoutsEnabled,
  detailsSubmitted,
  canManage,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  function handleConnect() {
    setError(null);
    setInfo(null);
    startTransition(async () => {
      const result = await trySave(() => startStripeConnect());
      if ("error" in result) {
        setError(result.error);
      } else {
        window.location.href = result.url;
      }
    });
  }

  function handleOpenDashboard() {
    setError(null);
    setInfo(null);
    startTransition(async () => {
      const result = await trySave(() => openStripeDashboard());
      if (result) setError(result.error);
    });
  }

  function handleRefresh() {
    setError(null);
    setInfo(null);
    startTransition(async () => {
      const result = await trySave(() => refreshStripeAccountStatus());
      if ("error" in result) setError(result.error);
      else
        setInfo(
          result.chargesEnabled && result.payoutsEnabled
            ? "Stripe is ready. You can take card payments."
            : result.detailsSubmitted
            ? "Stripe has your details and is checking them."
            : "Stripe still needs some details. Press Continue Stripe setup to finish.",
        );
    });
  }

  const status = !hasStripeAccount
    ? "disconnected"
    : chargesEnabled && payoutsEnabled
    ? "active"
    : detailsSubmitted
    ? "pending"
    : "incomplete";

  const badge =
    status === "active"
      ? <span className="rounded-full bg-green-500/15 text-ws-green px-2 py-0.5 text-xs font-medium">Active</span>
      : status === "pending"
      ? <span className="rounded-full bg-amber-500/15 text-ws-amber px-2 py-0.5 text-xs font-medium">Under review</span>
      : status === "incomplete"
      ? <span className="rounded-full bg-amber-500/15 text-ws-amber px-2 py-0.5 text-xs font-medium">Setup incomplete</span>
      : <span className="rounded-full bg-muted text-muted-foreground px-2 py-0.5 text-xs font-medium">Not connected</span>;

  return (
    <SettingsCard id="card-payments" title="Card payments" badge={badge}>
      <p className="text-sm text-muted-foreground">
        Connect Stripe so customers can pay by card from a link on every invoice. The money goes straight to your bank
        account. Stripe charges 1.5% + 20p for each UK card payment, and AI Garage adds a small fee on top.
      </p>

      {status === "disconnected" && (
        <div>
          <Button onClick={handleConnect} disabled={!canManage} loading={pending}>
            Connect Stripe
          </Button>
          {!canManage && (
            <p className="mt-2 text-xs text-muted-foreground">
              Only owners and admins can connect a payment account.
            </p>
          )}
        </div>
      )}

      {status === "incomplete" && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={handleConnect} disabled={!canManage} loading={pending}>
            Continue Stripe setup
          </Button>
          <Button variant="outline" onClick={handleRefresh} disabled={pending}>
            Refresh status
          </Button>
        </div>
      )}

      {(status === "pending" || status === "active") && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={handleOpenDashboard} disabled={pending}>
            Open Stripe dashboard
          </Button>
          <Button variant="outline" onClick={handleRefresh} disabled={pending}>
            Refresh status
          </Button>
        </div>
      )}

      <ul className="text-xs text-muted-foreground space-y-1 pt-1 border-t">
        <li>Taking card payments: {chargesEnabled ? "on" : "not yet"}</li>
        <li>Paying out to your bank: {payoutsEnabled ? "on" : "not yet"}</li>
        <li>Your details sent to Stripe: {detailsSubmitted ? "yes" : "not yet"}</li>
      </ul>

      <SaveResult info={info} error={error} />
    </SettingsCard>
  );
}
