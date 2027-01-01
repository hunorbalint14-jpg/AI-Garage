"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Check, Copy, FlaskConical, Sparkles, X } from "lucide-react";
import type { SetupChecklist } from "@/lib/setup-checklist";
import { dismissSetupChecklist } from "@/app/staff/checklist-actions";
import { seedDemoSandbox } from "@/app/staff/sandbox-actions";
import { useConfirm } from "@/components/confirm-provider";
import { trySave } from "@/lib/try-save";

// Setup checklist card (#506 PR 2). Owner/admin only; every step derives from
// real data, so ticking happens by doing the thing. "Ask Val" primes the
// support assistant with the step's how-to via /staff?assist=…

function legacyCopy(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    ta.remove();
  }
}

function Ring({ done, total }: { done: number; total: number }) {
  const r = 15;
  const c = 2 * Math.PI * r;
  const frac = total === 0 ? 0 : done / total;
  return (
    <svg viewBox="0 0 38 38" className="h-10 w-10 -rotate-90" aria-hidden>
      <circle cx="19" cy="19" r={r} fill="none" strokeWidth="4" className="stroke-border" />
      <circle
        cx="19"
        cy="19"
        r={r}
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={`${c * frac} ${c}`}
        className="stroke-ws-green transition-[stroke-dasharray] duration-500"
      />
    </svg>
  );
}

export function SetupChecklistCard({ checklist, canDismiss }: { checklist: SetupChecklist; canDismiss: boolean }) {
  const [pending, startTransition] = useTransition();
  const [copied, setCopied] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [hideError, setHideError] = useState<string | null>(null);
  const [seedError, setSeedError] = useState<string | null>(null);
  const confirm = useConfirm();
  const left = checklist.total - checklist.done;

  async function handleSeed() {
    setSeedError(null);
    setSeeding(true);
    const res = await trySave(() => seedDemoSandbox());
    setSeeding(false);
    if ("error" in res) setSeedError(res.error);
  }

  function handleDismiss() {
    void confirm({
      title: "Hide the setup checklist?",
      description:
        "It hides for everyone in the organisation and won't come back. Everything you've already set up stays set up.",
      confirmLabel: "Hide checklist",
    }).then((ok) => {
      if (!ok) return;
      setHideError(null);
      startTransition(async () => {
        const res = await trySave(() => dismissSetupChecklist());
        if ("error" in res) setHideError(res.error);
      });
    });
  }

  function copyBookingUrl() {
    const flash = () => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    };
    // clipboard API needs a secure context — fall back for http dev.
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(checklist.bookingUrl).then(flash, () => legacyCopy(checklist.bookingUrl) && flash());
    } else if (legacyCopy(checklist.bookingUrl)) {
      flash();
    }
  }

  return (
    <div className="rounded-md border border-border bg-card p-[22px]">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <Ring done={checklist.done} total={checklist.total} />
          <div>
            <h2 className="text-xs uppercase tracking-[0.04em] text-muted-foreground">
              Getting set up · {checklist.done}/{checklist.total}
            </h2>
            <div className="text-base font-semibold text-foreground">
              {checklist.done === 0 ? "Welcome — let's get you trading" : `Keep going: ${left} step${left === 1 ? "" : "s"} left`}
            </div>
          </div>
        </div>
        {canDismiss && (
          <button
            type="button"
            onClick={handleDismiss}
            disabled={pending}
            aria-label="Hide the setup checklist"
            className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground pointer-coarse:-m-2.5 pointer-coarse:grid pointer-coarse:place-items-center pointer-coarse:h-11 pointer-coarse:w-11"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {hideError && <p role="alert" className="mt-2 text-xs text-ws-red">{hideError}</p>}

      <div className="mt-4 grid gap-px sm:grid-cols-2 lg:grid-cols-3">
        {checklist.steps.map((s) => (
          <div
            key={s.key}
            className={`flex items-start gap-2.5 rounded-sm border border-transparent p-2.5 ${s.done ? "opacity-80" : "hover:border-border"}`}
          >
            <span
              className={`mt-0.5 grid h-4.5 w-4.5 flex-none place-items-center rounded-full border ${
                s.done ? "border-ws-green/50 bg-ws-green/15 text-ws-green" : "border-border text-transparent"
              }`}
            >
              <Check className="h-3 w-3" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-x-2">
                {s.href && !s.done ? (
                  <Link href={s.href} className="text-sm font-semibold text-foreground underline-offset-2 hover:underline pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">
                    {s.label}
                  </Link>
                ) : (
                  <span className="text-sm font-semibold text-foreground">{s.label}</span>
                )}
                {s.done && <span className="sr-only">Done</span>}
                {s.optional && (
                  <span className="text-xs uppercase tracking-[0.04em] text-muted-foreground">optional</span>
                )}
              </div>
              <div className="mt-[2px] text-xs leading-normal text-muted-foreground">{s.detail}</div>
              <div className="mt-1 flex items-center gap-3 pointer-coarse:not-empty:-mb-2.5 pointer-coarse:not-empty:-mt-1.5">
                {s.key === "booking" && checklist.bookingLive && (
                  <button
                    type="button"
                    onClick={copyBookingUrl}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-11"
                  >
                    <Copy className="h-3 w-3" /> {copied ? "Copied!" : "Copy link"}
                  </button>
                )}
                {!s.done && (
                  <Link
                    href={`/staff?assist=${encodeURIComponent(s.ask)}`}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-11"
                  >
                    <Sparkles className="h-3 w-3" /> Ask Val
                  </Link>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {checklist.sandboxOffer && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-3.5">
          <button
            type="button"
            onClick={() => void handleSeed()}
            disabled={seeding}
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-accent disabled:opacity-60 pointer-coarse:min-h-11"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            {seeding ? "Loading sample data…" : "Explore with sample data"}
          </button>
          <span className="text-xs text-muted-foreground">
            Six customers, a week of bookings, jobs and an invoice — clearly badged, one click to wipe.
          </span>
          {seedError && <span role="alert" className="text-xs text-red-400">{seedError}</span>}
        </div>
      )}
    </div>
  );
}
