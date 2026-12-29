"use client";

import { useEffect, useRef, useState } from "react";
import { X, Sparkles } from "lucide-react";
import { TrackedLink as Link } from "@/components/nav-progress";
import { Button } from "@/components/ui/button";
import { latestRelease, type ReleaseEntryKind } from "@/lib/release-notes";

// One-shot "What's new" popup: shows when the latest release version hasn't
// been dismissed on this browser, and never again until the version changes.
// localStorage (not per-user server state) mirrors the support widget's peek
// toast — per-device is fine for an announcement.

const SEEN_KEY = "whats-new-seen";

const KIND_STYLE: Record<ReleaseEntryKind, string> = {
  new: "border-ws-green-border bg-ws-green-bg text-ws-green",
  improved: "border-[#1e3a5f] bg-[#132030] text-[#7cb8f5]",
  fixed: "border-ws-amber-border bg-ws-amber-bg text-ws-amber",
};

export function WhatsNewPopup({ garageSince }: { garageSince?: string }) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const release = latestRelease();

  useEffect(() => {
    if (!release) return;
    // Nothing in it is new to a garage that joined after it.
    if (garageSince && release.date <= garageSince.slice(0, 10)) return;
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(SEEN_KEY);
    } catch {
      return; // storage unavailable — never nag
    }
    if (seen === release.version) return;
    // Small delay so the popup never competes with the page paint.
    const t = setTimeout(() => setOpen(true), 1200);
    return () => clearTimeout(t);
  }, [release, garageSince]);

  function dismiss() {
    try {
      localStorage.setItem(SEEN_KEY, release.version);
    } catch {
      /* still close */
    }
    setOpen(false);
  }

  useEffect(() => {
    if (open && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [open]);

  // Closing it this way, not by unmounting, puts focus back where it was.
  const close = () => dialogRef.current?.close();

  if (!open || !release) return null;

  return (
    <dialog
      ref={dialogRef}
      aria-label="What's new"
      onClose={dismiss}
      onClick={(e) => e.target === e.currentTarget && close()}
      className="m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-2xl border border-ws-border bg-[#111418] text-ws-text shadow-[0_24px_64px_rgba(0,0,0,.65)] backdrop:bg-black/55 animate-in fade-in zoom-in-95 duration-200 motion-reduce:animate-none"
    >
      <div className="flex items-center gap-2.5 border-b border-[#22262e] px-5 py-4">
        <span className="grid h-8 w-8 flex-none place-items-center rounded-lg border border-ws-green-border bg-ws-green-bg text-ws-green">
          <Sparkles className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold text-ws-text">What&apos;s new in AI Garage</div>
          <div className="text-xs tracking-[0.04em] text-ws-text-3">
            {release.version.toUpperCase()} ·{" "}
            {new Date(release.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }).toUpperCase()}
          </div>
        </div>
        <button
          onClick={close}
          aria-label="Close"
          className="grid h-7 w-7 place-items-center rounded-md text-ws-text-3 hover:bg-ws-hover hover:text-ws-text"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="max-h-[55vh] overflow-y-auto overscroll-contain px-5 py-4">
        {release.summary && <p className="mb-3 text-sm leading-relaxed text-ws-text-2">{release.summary}</p>}
        <ul className="flex flex-col gap-2.5">
          {release.entries.map((entry, i) => (
            <li key={i} className="flex items-start gap-2.5">
              <span
                className={`mt-0.5 w-[66px] flex-none rounded-full border px-1.5 py-px text-center text-xs uppercase tracking-[0.04em] ${KIND_STYLE[entry.kind]}`}
              >
                {entry.kind}
              </span>
              <span className="text-sm leading-snug text-[#d6dae0]">{entry.title}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-[#22262e] bg-[#0e1116] px-5 py-3.5">
        <Link
          href="/staff/whats-new"
          onClick={close}
          className="text-sm text-ws-text-2 underline-offset-2 hover:text-ws-text hover:underline"
        >
          See all updates
        </Link>
        <Button size="lg" onClick={close}>
          Got it
        </Button>
      </div>
    </dialog>
  );
}
