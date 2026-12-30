"use client";

import { useState, useTransition } from "react";
import { useConfirm } from "@/components/confirm-provider";
import { setFeatureFlag } from "./actions";

// On/off switch for one feature flag. It changes every garage at once, so it asks
// first; then it flips straight away and goes back with a message if saving fails.
export function FlagToggle({
  flagKey,
  label,
  initialEnabled,
}: {
  flagKey: string;
  label: string;
  initialEnabled: boolean;
}) {
  const confirm = useConfirm();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function toggle() {
    const next = !enabled;
    const ok = await confirm({
      title: `Switch ${next ? "on" : "off"} "${label}" for every garage?`,
      description: "It changes for all of them within about 30 seconds.",
      confirmLabel: next ? "Switch on" : "Switch off",
      destructive: !next,
    });
    if (!ok) return;
    setEnabled(next); // optimistic
    setError(null);
    startTransition(async () => {
      const res = await setFeatureFlag(flagKey, next);
      if ("error" in res) {
        setEnabled(!next); // rollback
        setError(res.error);
      }
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={label}
        onClick={toggle}
        disabled={pending}
        className={`relative after:absolute after:-inset-2.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
          enabled ? "bg-[#22c55e]" : "bg-[#2a2f37]"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
            enabled ? "translate-x-[22px]" : "translate-x-0.5"
          }`}
        />
      </button>
      {error && <span role="alert" className="max-w-44 text-right text-[11px] text-[#ff7b7b]">{error}</span>}
    </div>
  );
}
