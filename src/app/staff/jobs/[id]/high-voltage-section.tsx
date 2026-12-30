"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { trySave } from "@/lib/try-save";
import { setJobHighVoltage } from "../actions";
import type { HvWarning } from "@/lib/ev-readiness";

export function HighVoltageSection({
  jobId,
  initialHighVoltage,
  warning,
}: {
  jobId: string;
  initialHighVoltage: boolean;
  warning: HvWarning;
}) {
  const [highVoltage, setHighVoltage] = useState(initialHighVoltage);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleToggle() {
    const next = !highVoltage;
    setHighVoltage(next);
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => setJobHighVoltage(jobId, next));
      if ("error" in result) {
        setHighVoltage(!next);
        setError(result.error);
      }
    });
  }

  const teamPage = (
    <>
      An owner or admin can update training records on the{" "}
      <Link href="/staff/staff-members" className="underline">Team page</Link>.
    </>
  );

  return (
    <section className="rounded-lg border p-4 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 id="high-voltage" className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
            High-voltage vehicle
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Flag EVs and hybrids so only HV-qualified technicians (IMI TechSafe level 2+) pick up
            the work.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={highVoltage}
          aria-labelledby="high-voltage"
          onClick={handleToggle}
          disabled={pending}
          className="flex shrink-0 cursor-pointer items-center gap-2 rounded-md p-1 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed pointer-coarse:min-h-11"
        >
          <span aria-hidden className={highVoltage ? "text-ws-amber" : "text-muted-foreground"}>{highVoltage ? "Yes" : "No"}</span>
          <span
            aria-hidden
            className={`flex h-6 w-11 items-center rounded-full border px-0.5 transition-colors ${highVoltage ? "border-amber-500 bg-amber-500" : "border-ws-text-3 bg-transparent"}`}
          >
            <span className={`h-4 w-4 rounded-full transition-transform ${highVoltage ? "translate-x-5 bg-black" : "bg-ws-text-3"}`} />
          </span>
        </button>
      </div>

      {highVoltage && warning.kind === "no_qualified_techs" && (
        <p className="rounded-md border border-ws-red-border bg-ws-red-bg px-3 py-2 text-xs text-ws-red">
          ⚠ No technician at this location holds an in-date HV qualification. Record one
          before this work starts. {teamPage}
        </p>
      )}
      {highVoltage && warning.kind === "assignee_unqualified" && (
        <p className="rounded-md border border-ws-amber-border bg-ws-amber-bg px-3 py-2 text-xs text-ws-amber">
          ⚠ {warning.assigneeName} has no recorded HV qualification (level 2+ needed). Reassign or
          update their record. {teamPage}
        </p>
      )}
      {highVoltage && warning.kind === "assignee_expired" && (
        <p className="rounded-md border border-ws-amber-border bg-ws-amber-bg px-3 py-2 text-xs text-ws-amber">
          ⚠ {warning.assigneeName}&apos;s HV qualification has expired. Reassign or renew it.{" "}
          {teamPage}
        </p>
      )}
      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}
    </section>
  );
}
