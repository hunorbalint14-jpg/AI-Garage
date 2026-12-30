"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { X } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { notSent } from "@/lib/send-outcome";
import { sendReminder } from "./actions";
import {
  DeckRow,
  HealthAvatar,
  HealthRing,
  LABEL_CLASS,
  PlateChip,
  fmtGBP,
  fmtGBP0,
} from "./customers-ui";
import { DUE_TEXT_CLASS, type InsightAction } from "@/lib/customer-insights";
import { trySave } from "@/lib/try-save";

// The right-hand preview: everything needed to act on a customer without
// leaving the list. Read-only apart from the action rail, which runs the same
// server actions the record page uses — no parallel code path.

const STAT_LABEL_CLASS = "text-xs uppercase tracking-[0.04em] text-ws-text-3";

export function PreviewPanel({ row, onClose }: { row: DeckRow; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  // Under xl this covers the list, so the keyboard has to move with it and back.
  useEffect(() => {
    if (window.matchMedia("(min-width: 1280px)").matches) return;
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => before?.focus();
  }, []);

  return (
    <aside
      ref={ref}
      tabIndex={-1}
      className="animate-cd-slide-in overflow-hidden rounded-[10px] border border-ws-border bg-ws-card xl:sticky xl:top-0"
      aria-label={`Preview — ${row.name ?? "customer"}`}
    >
      <div className="flex items-center gap-3 border-b border-ws-border p-4">
        <HealthAvatar name={row.name} health={row.health} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-ws-text">{row.name ?? "Unnamed customer"}</p>
          <p className="truncate text-xs text-ws-text-3">{row.contact}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close preview"
          className="grid h-11 w-11 flex-none place-items-center text-ws-text-3 transition-colors hover:text-ws-text sm:h-8 sm:w-8"
        >
          <X className="h-[15px] w-[15px]" />
        </button>
      </div>

      <div className="flex items-center gap-[14px] border-b border-ws-border px-4 py-[14px]">
        <HealthRing health={row.health} size={56} r={25} stroke={5}>
          <span className="text-[14px] font-bold text-ws-text">{row.health}</span>
        </HealthRing>
        <div className="grid flex-1 grid-cols-2 gap-x-4 gap-y-1">
          <Stat label="Lifetime" value={fmtGBP0(row.lifetimeValue)} />
          <Stat label="Visits" value={String(row.visitCount)} />
          <Stat label="On account" value={row.balance > 0 ? fmtGBP(row.balance) : "£0"} />
          <Stat label="Last in" value={row.lastIn} />
        </div>
      </div>

      <div className="m-4 rounded-[10px] border border-ws-purple-border bg-ws-purple-bg p-3">
        <p className={`${LABEL_CLASS} mb-1.5 text-ws-purple`}>AI summary</p>
        <p className="text-sm leading-[1.55] text-ws-text">{row.brief}</p>
      </div>

      <ActionRail customerId={row.id} actions={row.actions} />

      {row.vehicles.length > 0 && (
        <div className="px-4 pb-[14px]">
          <p className={`${LABEL_CLASS} mb-1.5`}>Vehicles</p>
          <div className="flex flex-col gap-1.5">
            {row.vehicles.map((v) => (
              <div
                key={v.registration}
                className="flex items-center justify-between gap-2 rounded-[8px] border border-ws-border px-2.5 py-[7px]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <PlateChip reg={v.registration} />
                  <span className="truncate text-xs text-ws-text-2">{v.model}</span>
                </span>
                <span className={`whitespace-nowrap text-xs ${DUE_TEXT_CLASS[v.urgency]}`}>
                  {v.due}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="border-t border-ws-border p-4">
        <Link
          href={`/staff/customers/${row.id}`}
          className={buttonVariants({ variant: "outline", size: "lg", className: "w-full" })}
        >
          Open full record →
        </Link>
      </div>
    </aside>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className={STAT_LABEL_CLASS}>{label}</p>
      <p className="text-[14px] font-semibold tabular-nums text-ws-text">{value}</p>
    </div>
  );
}

/**
 * Up to three next-best actions. Reminders send for real (same action as the
 * record page's Send reminder button) and report what actually went out;
 * anything conversational hands over to the record page's composer rather than
 * firing off AI-written text nobody read.
 */
function ActionRail({ customerId, actions }: { customerId: string; actions: InsightAction[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [running, setRunning] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function run(action: InsightAction) {
    setError(null);
    setDone(null);
    if (action.kind === "draft") {
      router.push(`/staff/customers/${customerId}?draft=${encodeURIComponent(action.topic)}`);
      return;
    }
    if (action.kind === "plan") {
      router.push(`/staff/customers/${customerId}#membership`);
      return;
    }
    if (action.kind === "link") {
      router.push(action.href);
      return;
    }
    setRunning(action.key);
    startTransition(async () => {
      const result = await trySave(() => sendReminder(action.vehicleId, action.reminderType));
      setRunning(null);
      if ("error" in result) setError(result.error);
      else {
        setDone(`Sent by ${result.channels.join(" + ")}`);
        if (result.failed.length > 0) setError(notSent(result.failed));
      }
    });
  }

  if (actions.length === 0) return null;

  return (
    <div className="flex flex-col gap-1.5 px-4 pb-[14px]">
      <p className={`${LABEL_CLASS} mb-0.5`}>What to do next</p>
      {actions.map((a) => (
        <button
          key={a.key}
          type="button"
          disabled={pending}
          onClick={() => run(a)}
          className="flex w-full items-center justify-between gap-2 rounded-[8px] border border-ws-border bg-ws-hover px-3 py-2 text-left text-sm font-medium text-ws-text transition-colors hover:border-ws-text-3 disabled:opacity-50"
        >
          <span>{a.label}</span>
          <span className="flex-none text-ws-text-3">{running === a.key ? "…" : "→"}</span>
        </button>
      ))}
      {done && <p role="status" className="animate-cd-fade-up text-xs text-ws-green">✓ {done}</p>}
      {error && <p role="alert" className="text-xs text-ws-red">{error}</p>}
    </div>
  );
}
