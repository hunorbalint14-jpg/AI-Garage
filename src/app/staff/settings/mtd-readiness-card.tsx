import type { MtdReadiness } from "@/lib/mtd-readiness";
import { SettingsCard } from "./settings-card";

// MTD readiness (docs/mtd-readiness.md WS4) — server-rendered, derived
// checklist. Careful wording: AI Garage is a digital-link SOURCE feeding
// HMRC-recognised software; it is not itself HMRC-recognised and must
// never claim to be.

const STATUS = {
  ok: { label: "Done", className: "bg-ws-green-bg text-ws-green" },
  warn: { label: "Check", className: "bg-ws-amber-bg text-ws-amber" },
  todo: { label: "To do", className: "bg-ws-red-bg text-ws-red" },
};

export function MtdReadinessCard({ readiness }: { readiness: MtdReadiness }) {
  return (
    <SettingsCard
      title="Making Tax Digital"
      badge={readiness.ready ? (
            <span className="rounded-full bg-ws-green-bg text-ws-green px-2 py-0.5 text-xs font-medium">
              Ready
            </span>
          ) : (
            <span className="rounded-full bg-ws-amber-bg text-ws-amber px-2 py-0.5 text-xs font-medium">
              Action needed
            </span>
          )}
    >
      <p className="text-sm text-muted-foreground">
        HMRC wants your sales records to reach your tax software without anyone typing them in again. AI Garage keeps
        the records and sends them to your accounting software. That software, or your accountant, files the return.
      </p>

      <ul className="flex flex-col gap-3">
        {readiness.checks.map((c) => (
          <li key={c.key} className="flex items-start gap-3">
            <span className={`mt-0.5 w-14 shrink-0 rounded-full py-0.5 text-center text-xs font-medium ${STATUS[c.status].className}`}>
              {STATUS[c.status].label}
            </span>
            <div>
              <p className="text-sm font-medium">{c.label}</p>
              <p className="text-xs text-muted-foreground">{c.detail}</p>
            </div>
          </li>
        ))}
      </ul>

      <p className="text-xs text-muted-foreground border-t pt-3">
        AI Garage works with HMRC-recognised MTD software (Xero, QuickBooks, Sage) — it is not
        itself listed on HMRC&rsquo;s software directory and does not file returns.
      </p>
    </SettingsCard>
  );
}
