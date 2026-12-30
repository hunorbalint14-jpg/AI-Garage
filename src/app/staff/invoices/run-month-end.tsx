"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarClock, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";
import { runMonthEnd, type MonthEndResult } from "../customers/[id]/consolidated-actions";

// Org-wide month-end run (#504 PR 3): one consolidated invoice per account
// with billable jobs at the active branch, for the picked month.

function lastMonthValue(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function fmtGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

export function RunMonthEnd({ branchName }: { branchName: string }) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(lastMonthValue);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Extract<MonthEndResult, { success: true }> | null>(null);

  async function handleRun() {
    if (!month) return setError("Choose a month.");
    const [y, m] = month.split("-").map(Number);
    const monthName = new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    const ok = await confirm({
      title: `Raise ${monthName} invoices for ${branchName}?`,
      description:
        "Each trade account on monthly billing gets one draft invoice for its finished jobs at this branch. Nothing is sent to customers yet.",
      confirmLabel: "Raise invoices",
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    setResult(null);
    const res = await trySave(() => runMonthEnd({
      fromIso: new Date(Date.UTC(y, m - 1, 1)).toISOString(),
      toIso: new Date(Date.UTC(y, m, 1)).toISOString(),
    }));
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setResult(res);
  }

  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CalendarClock className="h-3.5 w-3.5" /> Run month end
      </Button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2">
      <input
        aria-label="Month"
        type="month"
        value={month}
        onChange={(e) => setMonth(e.target.value)}
        disabled={busy}
        className="rounded-md border bg-transparent px-2 py-1 text-sm"
      />
      <Button size="sm" onClick={handleRun} loading={busy}>
        Raise monthly invoices
      </Button>
      <Button size="icon-sm" variant="ghost" onClick={() => setOpen(false)} disabled={busy} aria-label="Close month end">
        <X className="h-4 w-4" />
      </Button>
      {error && <p role="alert" className="w-full text-sm text-ws-red">{error}</p>}
      {result && (
        <div role="status" className="w-full text-sm">
          {result.raised.length === 0 && result.failed.length === 0 && (
            <p className="text-muted-foreground">No trade account had unbilled jobs at {branchName} in that month.</p>
          )}
          <ul className="flex flex-col gap-1">
            {result.raised.map((r) => (
              <li key={r.invoiceId}>
                <Link href={`/staff/invoices/${r.invoiceId}`} className="font-mono underline">{r.invoiceNumber}</Link>{" "}
                {r.customerName}, {r.jobCount} job{r.jobCount === 1 ? "" : "s"}, {fmtGBP(r.total)}
              </li>
            ))}
            {result.failed.map((f) => (
              <li key={f.customerId} className="text-ws-red">
                <Link href={`/staff/customers/${f.customerId}`} className="underline">{f.customerName}</Link> wasn&apos;t invoiced. {f.error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
