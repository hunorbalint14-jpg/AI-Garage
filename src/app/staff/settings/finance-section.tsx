"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { saveFinanceConfig, type FinanceConfigView } from "./finance-actions";
import { Input } from "@/components/ui/input";
import { trySave } from "@/lib/try-save";
import { SaveResult, SettingsCard } from "./settings-card";

// Customer finance ("Spread the cost" on quotes). Bumper-only for now;
// Payment Assist appears once its adapter lands. Credentials are write-only:
// staff can replace them but never read them back.

export function FinanceSection({
  initial,
  canManage,
}: {
  initial: FinanceConfigView | null;
  canManage: boolean;
}) {
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [demoMode, setDemoMode] = useState(initial?.demoMode ?? true);
  const [minAmount, setMinAmount] = useState(initial?.minAmount ?? 100);
  const [apiKey, setApiKey] = useState("");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  const hasCredentials = initial?.hasCredentials ?? false;

  function handleSave() {
    setError(null);
    setSaved(false);
    if (enabled && !hasCredentials && (!apiKey.trim() || !secret)) {
      setError("Enter the Bumper API key and secret before you turn this on.");
      return;
    }
    startTransition(async () => {
      const result = await trySave(() => saveFinanceConfig({
        provider: "bumper",
        enabled,
        demoMode,
        minAmount: Number(minAmount),
        apiKey: apiKey || undefined,
        secret: secret || undefined,
      }));
      if ("error" in result) setError(result.error);
      else {
        setSaved(true);
        setApiKey("");
        setSecret("");
        
      }
    });
  }

  return (
    <SettingsCard id="customer-finance" title="Customer finance (Bumper)" onEdit={() => setSaved(false)}>
      <p className="text-sm text-muted-foreground">
        Adds &quot;Spread the cost&quot; to quotes and invoices above the smallest amount you set. Customers apply on
        Bumper&apos;s own page, so their card and credit details never reach AI Garage. You need a Bumper partner
        account: email integrations@bumper.co.
      </p>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            disabled={!canManage || pending}
          />
          Offer finance to customers
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={demoMode}
            onChange={(e) => setDemoMode(e.target.checked)}
            disabled={!canManage || pending}
          />
          Test mode
        </label>
        <label className="flex items-center gap-2">
          Smallest quote total £
          <Input
            type="number"
            min={0}
            step={10}
            className="w-24"
            value={minAmount}
            onChange={(e) => setMinAmount(Number(e.target.value))}
            disabled={!canManage || pending}
          />
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-muted-foreground">
          API key {hasCredentials && <span className="text-ws-green">(saved, leave blank to keep)</span>}
          <Input
            type="password"
            className="mt-1 text-foreground"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={hasCredentials ? "••••••••" : "From your Bumper onboarding pack"}
            disabled={!canManage || pending}
            autoComplete="off"
          />
        </label>
        <label className="text-xs text-muted-foreground">
          Secret {hasCredentials && <span className="text-ws-green">(saved, leave blank to keep)</span>}
          <Input
            type="password"
            className="mt-1 text-foreground"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={hasCredentials ? "••••••••" : "Paste exactly as issued"}
            disabled={!canManage || pending}
            autoComplete="off"
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        Paste the secret exactly as Bumper sent it, with any spaces. We store it encrypted, and you can replace it but
        not see it again.
      </p>

            {canManage && (
        <div>
          <Button size="sm" variant="outline" onClick={handleSave} loading={pending}>
            Save finance settings
          </Button>
        </div>
      )}
      <SaveResult info={saved ? "Saved." : null} error={error} />
    </SettingsCard>
  );
}
