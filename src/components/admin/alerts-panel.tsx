"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import type { AlertRuleView } from "@/lib/platform/alerts";
import { useState } from "react";
import { setAlertRuleEnabled, sendTestAlert } from "@/app/admin/health/alert-actions";

// Answers "would an alert actually reach a human?" without causing an outage —
// it goes down the same deliverAlert() path a real firing rule uses (#450).
function TestAlertButton() {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  function run() {
    setResult(null);
    setFailed(false);
    startTransition(async () => {
      const res = await sendTestAlert();
      if ("error" in res) {
        setFailed(true);
        setResult(res.error);
        return;
      }
      const via = [res.slack ? "Slack" : null, res.email ? `email (${res.recipients.length})` : null]
        .filter(Boolean)
        .join(" + ");
      setResult(`Sent via ${via}. Check it arrived.`);
    });
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={run}
        disabled={pending}
        className="rounded border border-[#2a2f37] bg-[#171b21] px-2 py-1 text-[11px] text-[#9aa1ad] transition-colors hover:text-white disabled:opacity-50"
      >
        {pending ? "Sending…" : "Send test alert"}
      </button>
      {result && (
        <span role={failed ? "alert" : "status"} className={`text-[11px] ${failed ? "text-[#ff7b7b]" : "text-[#22c55e]"}`}>{result}</span>
      )}
    </span>
  );
}

const SEV_BADGE: Record<string, string> = {
  "SEV-1": "text-[#ff7b7b] bg-[#3a1a1a] border-[#5a2424]",
  "SEV-2": "text-[#ff7b7b] bg-[#3a1a1a] border-[#5a2424]",
  "SEV-3": "text-[#f5c451] bg-[#2e2410] border-[#5a4a1f]",
  "SEV-4": "text-[#7aa2ff] bg-[#1c2740] border-[#2c3c63]",
};

function RuleRow({ rule }: { rule: AlertRuleView }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle() {
    setError(null);
    startTransition(async () => {
      const res = await setAlertRuleEnabled(rule.id, !rule.enabled);
      if ("error" in res) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <tr className={`border-t border-[#23272f] ${rule.firing ? "bg-gradient-to-r from-[#3a1a1a] to-transparent" : ""}`}>
      <td className="px-3 py-2">
        <div className="font-medium text-white">{rule.name}</div>
        <div className="font-mono text-[11px] text-[#8b93a1]">
          {rule.metric} {rule.operator} {rule.threshold} · {rule.window_secs}s
        </div>
      </td>
      <td data-label="From" className="px-3 py-2 text-xs text-[#9aa1ad]">{rule.source}</td>
      <td className="px-3 py-2">
        <span className={`rounded border px-1.5 py-0.5 text-[11px] font-bold ${SEV_BADGE[rule.severity]}`}>{rule.severity}</span>
      </td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap gap-1">
          {(rule.channels ?? []).map((c) => (
            <span key={c} className="rounded border border-[#2a2f37] bg-[#171b21] px-1.5 py-0.5 text-[11px] text-[#9aa1ad]">
              {c}
            </span>
          ))}
          {rule.auto_declare && <span className="rounded border border-[#5a2424] bg-[#3a1a1a] px-1.5 py-0.5 text-[11px] text-[#ff7b7b]">Declares an incident</span>}
        </div>
      </td>
      <td data-label="Now" className="px-3 py-2 text-center">
        {rule.firing ? <span className="text-[11px] font-semibold text-[#ff7b7b]">● Alerting</span> : <span className="text-[11px] text-[#8b93a1]">OK</span>}
      </td>
      <td data-label="Last reached" className="px-3 py-2 text-center">
        {rule.last_delivery === "none" ? (
          // The one state worth shouting about: it fired and nobody was told.
          <span className="text-[11px] font-semibold text-[#ff7b7b]">Reached nobody</span>
        ) : rule.last_delivery ? (
          <span className="text-[11px] text-[#9aa1ad]">{rule.last_delivery}</span>
        ) : (
          <span className="text-[11px] text-[#8b93a1]">Not sent yet</span>
        )}
      </td>
      <td className="px-3 py-2 text-right narrow:order-1">
        <button
          type="button"
          onClick={toggle}
          disabled={pending}
          role="switch"
          aria-checked={rule.enabled}
          aria-label={rule.name}
          className={`relative after:absolute after:-inset-3 h-5 w-9 rounded-full border transition-colors disabled:opacity-50 ${
            rule.enabled ? "border-[#22c55e] bg-[#22c55e]/30" : "border-[#2a2f37] bg-[#171b21]"
          }`}
        >
          <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${rule.enabled ? "left-[18px] bg-[#22c55e]" : "left-0.5 bg-[#9aa1ad]"}`} />
        </button>
        {error && <p role="alert" className="text-xs text-[#ff7b7b]">{error}</p>}
      </td>
    </tr>
  );
}

export function AlertsPanel({ rules }: { rules: AlertRuleView[] }) {
  const firing = rules.filter((r) => r.firing && r.enabled).length;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-semibold">Alert rules</h2>
        {firing > 0 && <span className="rounded border border-[#5a2424] bg-[#3a1a1a] px-2 py-0.5 text-[11px] text-[#ff7b7b]">{firing} alerting</span>}
        <TestAlertButton />
      </div>
      <div className="overflow-x-auto @container/list rounded-xl border border-[#23272f]">
        <table className="phone-cards w-full border-collapse text-sm">
          <thead className="bg-[#15181d] text-xs text-[#9aa1ad]">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Rule</th>
              <th className="px-3 py-2 text-left font-medium">From</th>
              <th className="px-3 py-2 text-left font-medium">Severity</th>
              <th className="px-3 py-2 text-left font-medium">Sent by</th>
              <th className="px-3 py-2 text-center font-medium">Now</th>
              <th className="px-3 py-2 text-center font-medium">Last reached</th>
              <th className="px-3 py-2 text-right font-medium">On</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <RuleRow key={r.id} rule={r} />
            ))}
            {rules.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-sm text-[#8b93a1]">
                  No alert rules yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-[#8b93a1]">
        Rules about uptime and scheduled jobs are checked every few minutes. Rules from Sentry, Stripe and
        Supabase don&apos;t run yet. If a rule can&apos;t reach Slack it emails us anyway, and &quot;Last reached&quot;
        shows what got through.
      </p>
    </div>
  );
}
