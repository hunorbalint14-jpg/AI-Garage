"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-provider";
import { disconnectAccounting, retryAccountingSync } from "./accounting-actions";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";
import { SaveResult, SettingsCard } from "./settings-card";

export type AccountingHealthView = {
  unsyncedInvoices: number;
  unsyncedPayments: number;
  unsyncedCreditNotes: number;
  failures30d: number;
  recentFailures: { id: string; entityType: string; error: string | null; createdAt: string }[];
  paidTotal30d: number;
  syncedPaidTotal30d: number;
};

export type AccountingConnectionView = {
  provider: "xero" | "quickbooks" | "sage";
  label: string; // "Xero" | "QuickBooks" | "Sage"
  displayName: string | null;
  connectedAt: string;
  needsReconnect: boolean;
  lastRefreshError: string | null;
};

type Props = {
  connection: AccountingConnectionView | null;
  health: AccountingHealthView | null;
  canManage: boolean;
};

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

const ENTITY_LABELS: Record<string, string> = {
  invoice: "Invoice",
  payment: "Payment",
  credit_note: "Credit note",
  payout: "Payout",
  contact: "Contact",
  connection: "Connection",
};

export function AccountingSection({ connection, health, canManage }: Props) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [retryNote, setRetryNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function handleConnect(provider: "xero" | "quickbooks" | "sage") {
    window.location.href = `/api/${provider}/connect/begin`;
  }

  async function handleDisconnect() {
    if (!connection) return;
    const ok = await confirm({
      title: connection.displayName
        ? `Disconnect ${connection.label} (${connection.displayName})?`
        : `Disconnect ${connection.label}?`,
      description:
        "New invoices and payments stop syncing until you reconnect. Already-synced records stay in your accounting system.",
      confirmLabel: "Disconnect",
      destructive: true,
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => disconnectAccounting());
      if ("error" in result) setError(result.error);
    });
  }

  function handleRetry() {
    setRetryNote(null);
    startTransition(async () => {
      const res = await trySave(() => retryAccountingSync());
      if ("error" in res) {
        setRetryNote(res.error);
      } else if (res.attempted === 0) {
        setRetryNote("Nothing to retry. Everything has been sent.");
      } else {
        setRetryNote(`Tried ${res.attempted} again and ${res.synced} went through. Any that failed are listed below.`);
      }
    });
  }

  const unsyncedTotal = health
    ? health.unsyncedInvoices + health.unsyncedPayments + health.unsyncedCreditNotes
    : 0;
  const driftPounds = health ? health.paidTotal30d - health.syncedPaidTotal30d : 0;
  const healthy = health ? unsyncedTotal === 0 && health.failures30d === 0 : false;

  return (
    <SettingsCard
      title="Accounting"
      badge={connection ? (
            <span className="rounded-full bg-ws-green-bg text-ws-green px-2 py-0.5 text-xs font-medium">
              {connection.label} connected
            </span>
          ) : (
            <span className="rounded-full bg-muted text-muted-foreground px-2 py-0.5 text-xs font-medium">
              Not connected
            </span>
          )}
    >
      <p className="text-sm text-muted-foreground">
        Sends every AI Garage invoice, payment and refund to your accounting system for you, so your accountant&apos;s
        books are up to date and nobody types them in again.
      </p>

      {connection?.needsReconnect ? (
        <div className="rounded-md border border-ws-red/40 bg-ws-red-bg px-4 py-3 flex flex-col gap-2">
          <p className="text-sm font-medium text-ws-red">
            {connection.label} sync has stopped — reconnect needed
          </p>
          <p className="text-xs text-muted-foreground">
            The saved authorisation has expired, so invoices and payments are no longer reaching{" "}
            {connection.label}. Reconnect to resume — anything issued in the meantime backfills
            automatically.
            {connection.lastRefreshError ? ` (${connection.lastRefreshError})` : null}
          </p>
          {canManage ? (
            <div>
              <Button size="sm" onClick={() => handleConnect(connection.provider)}>
                Reconnect {connection.label}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {connection ? (
        <div className="flex flex-col gap-3">
          <ul className="text-xs text-muted-foreground space-y-1">
            <li>
              Connected organisation:{" "}
              <span className="font-medium text-foreground">{connection.displayName ?? "—"}</span>
            </li>
            <li>
              Connected on:{" "}
              <span className="font-medium text-foreground">
                {new Date(connection.connectedAt).toLocaleDateString("en-GB", {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </span>
            </li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => handleConnect(connection.provider)} variant="outline" disabled={!canManage || pending}>
              Reconnect / switch organisation
            </Button>
            <Button onClick={handleDisconnect} variant="destructive" loading={pending} disabled={!canManage}>
              Disconnect
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => handleConnect("xero")} disabled={!canManage || pending}>
              Connect Xero
            </Button>
            <Button variant="outline" onClick={() => handleConnect("quickbooks")} disabled={!canManage || pending}>
              Connect QuickBooks
            </Button>
            <Button variant="outline" onClick={() => handleConnect("sage")} disabled={!canManage || pending}>
              Connect Sage
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">One accounting connection per organisation.</p>
        </div>
      )}

      <SaveResult error={error} />

      {/* CSV import/export is itself a valid MTD digital link — the
          compliant route for accountants on other software. Re-keying
          from screen or PDF is the banned path this replaces. */}
      {canManage && (
        <form action="/staff/settings/export/accounting" className="flex flex-col gap-3 border-t pt-3">
          <div>
            <h3 className="text-sm font-semibold">Sales file for your accountant</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              For an accountant who uses other software. It has one row for each invoice line, with its VAT, ready to
              import. Leave the dates empty for everything.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="export-from" className="text-xs">From</Label>
              <Input id="export-from" name="from" type="date" className="w-40" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="export-to" className="text-xs">To</Label>
              <Input id="export-to" name="to" type="date" className="w-40" />
            </div>
            <Button type="submit" variant="outline">Download CSV</Button>
          </div>
        </form>
      )}

      {!canManage && !connection && (
        <p className="text-xs text-muted-foreground">
          Only owners and admins can connect an accounting account.
        </p>
      )}

      {/* ── Books health ─────────────────────────────────────────── */}
      {connection && health && (
        <div className="rounded-md border p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              Are your books up to date?
              {healthy ? (
                <span className="rounded-full bg-ws-green-bg text-ws-green px-2 py-0.5 text-xs font-medium">
                  Up to date
                </span>
              ) : (
                <span className="rounded-full bg-ws-amber-bg text-ws-amber px-2 py-0.5 text-xs font-medium">
                  Needs attention
                </span>
              )}
            </h3>
            {canManage && !healthy && (
              <Button size="sm" variant="outline" onClick={handleRetry} loading={pending}>
                Try again now
              </Button>
            )}
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Invoices not sent</dt>
              <dd className={`font-medium ${health.unsyncedInvoices > 0 ? "text-ws-amber" : ""}`}>
                {health.unsyncedInvoices}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Payments not sent</dt>
              <dd className={`font-medium ${health.unsyncedPayments > 0 ? "text-ws-amber" : ""}`}>
                {health.unsyncedPayments}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Refunds not sent</dt>
              <dd className={`font-medium ${health.unsyncedCreditNotes > 0 ? "text-ws-amber" : ""}`}>
                {health.unsyncedCreditNotes}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Failures (30 days)</dt>
              <dd className={`font-medium ${health.failures30d > 0 ? "text-ws-amber" : ""}`}>
                {health.failures30d}
              </dd>
            </div>
          </dl>

          <p className="text-xs text-muted-foreground">
            Payments taken in the last 30 days: {gbp.format(health.paidTotal30d)} — of which{" "}
            {gbp.format(health.syncedPaidTotal30d)} has reached {connection.label}
            {driftPounds > 0.005 && (
              <span className="text-ws-amber font-medium"> ({gbp.format(driftPounds)} not yet in your books)</span>
            )}
            .
          </p>

          <p role="status" className="text-xs text-muted-foreground">{retryNote}</p>

          {health.recentFailures.length > 0 && (
            <div className="flex flex-col gap-1">
              <h4 className="text-xs font-medium">Recent failures</h4>
              <ul className="text-xs text-muted-foreground space-y-1">
                {health.recentFailures.map((f) => (
                  <li key={f.id} className="flex flex-col">
                    <span>
                      <span className="font-medium text-foreground">
                        {ENTITY_LABELS[f.entityType] ?? f.entityType}
                      </span>{" "}
                      —{" "}
                      {new Date(f.createdAt).toLocaleString("en-GB", {
                        timeZone: "Europe/London",
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    {f.error && <span role="alert" className="break-words">{f.error}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </SettingsCard>
  );
}
