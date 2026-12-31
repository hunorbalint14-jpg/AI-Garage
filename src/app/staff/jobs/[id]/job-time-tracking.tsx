"use client";

import { useOptimistic, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Play, Pause, Square, Clock, Pencil } from "lucide-react";
import { clockIn, clockOut, pauseClock, resumeClock, switchClock, adjustEntryDuration } from "../actions";
import { trySave } from "@/lib/try-save";
import { formatMinutes } from "@/lib/time-tracking";

export type TimeEntryView = {
  id: string;
  userId: string;
  userName: string;
  /** The labour line it was clocked on, null when it wasn't one. */
  lineId: string | null;
  status: string; // running | paused | completed
  minutes: number;
  canAdjust: boolean;
};

export type LabourLine = { id: string; description: string; estimateMinutes: number | null };

type ClockResult = { error: string } | { success: true };

type ClockPhase = "out" | "running" | "paused";

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  running: { label: "Running", className: "bg-ws-green-bg text-ws-green dark:bg-green-950/40 dark:text-green-400" },
  paused: { label: "Paused", className: "bg-ws-amber-bg text-ws-amber dark:bg-amber-950/40 dark:text-amber-400" },
  completed: { label: "Done", className: "bg-muted text-muted-foreground" },
};

export function JobTimeTracking({
  jobId,
  entries,
  lines,
  estimateMinutes,
  currentUserId,
}: {
  jobId: string;
  entries: TimeEntryView[];
  lines: LabourLine[];
  estimateMinutes: number;
  currentUserId: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const myActive = entries.find((e) => e.userId === currentUserId && e.status !== "completed") ?? null;
  const actual = entries.reduce((s, e) => s + e.minutes, 0);
  const overEstimate = estimateMinutes > 0 && actual > estimateMinutes;

  // Optimistic clock phase so the button reacts the instant it's tapped,
  // rather than waiting for the server action + router.refresh() round-trip.
  // useOptimistic reverts to the real (prop-derived) phase once the refreshed
  // server data lands, so a failed action self-corrects.
  const realPhase: ClockPhase = myActive ? (myActive.status === "paused" ? "paused" : "running") : "out";
  const [phase, setPhase] = useOptimistic<ClockPhase>(realPhase);

  const [onLine, setOnLine] = useOptimistic<string | null>(myActive?.lineId ?? null);

  // One labour line needs no choosing: its time is recorded against it.
  const choose = lines.length > 1;
  const lineName = new Map(lines.map((l) => [l.id, l.description]));

  function run(fn: () => Promise<ClockResult>, optimistic?: ClockPhase, line?: string | null) {
    setError(null);
    startTransition(async () => {
      if (optimistic) setPhase(optimistic);
      if (line !== undefined) setOnLine(line);
      const r = await trySave(fn);
      if ("error" in r) setError(r.error);
      else router.refresh();
    });
  }

  return (
    <section className="rounded-lg border p-4">
      <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 mb-3 flex items-center gap-2">
        <Clock className="h-4 w-4" /> Time tracking
      </h2>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-baseline gap-4">
          <div>
            <p className="text-xs text-muted-foreground">Actual (active)</p>
            <p className={`text-lg font-bold tabular-nums ${overEstimate ? "text-ws-amber dark:text-amber-400" : ""}`}>
              {formatMinutes(actual)}
            </p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Estimate</p>
            <p className="text-lg font-bold tabular-nums">{estimateMinutes > 0 ? formatMinutes(estimateMinutes) : "—"}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {phase === "out" && !choose && (
            <button
              type="button"
              onClick={() => run(() => clockIn(jobId, lines[0]?.id ?? null), "running")}
              disabled={pending}
              className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
            >
              <Play className="h-4 w-4" /> Clock in
            </button>
          )}
          {/* Optimistic clock-in flips the phase before the new entry id exists;
              show a disabled placeholder until router.refresh() lands myActive. */}
          {phase !== "out" && !myActive && (
            <button
              type="button"
              disabled
              className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium opacity-50"
            >
              <Play className="h-4 w-4" /> Starting…
            </button>
          )}
          {phase === "running" && myActive && (
            <button
              type="button"
              onClick={() => run(() => pauseClock(myActive.id), "paused")}
              disabled={pending}
              className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
            >
              <Pause className="h-4 w-4" /> Pause
            </button>
          )}
          {phase === "paused" && myActive && (
            <button
              type="button"
              onClick={() => run(() => resumeClock(myActive.id), "running")}
              disabled={pending}
              className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
            >
              <Play className="h-4 w-4" /> Resume
            </button>
          )}
          {phase !== "out" && myActive && (
            <button
              type="button"
              onClick={() => run(() => clockOut(myActive.id), "out")}
              disabled={pending}
              className="inline-flex items-center gap-2 rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              <Square className="h-4 w-4" /> Clock out
            </button>
          )}
        </div>
      </div>

      {choose && (
        <div className="mt-4">
          {phase === "out" && <p className="mb-2 text-sm text-muted-foreground">What are you starting on?</p>}
          <ul className="flex flex-col gap-2">
            {[...lines, { id: null, description: "Something else on this job", estimateMinutes: null }].map((l) => {
              const active = phase !== "out" && onLine === l.id;
              const mine = entries.filter((e) => e.lineId === l.id);
              const spent = mine.length > 0 ? formatMinutes(mine.reduce((s, e) => s + e.minutes, 0)) : null;
              const estimate = l.estimateMinutes ? formatMinutes(l.estimateMinutes) : null;
              const detail = spent ? (estimate ? `${spent} of ${estimate}` : spent) : estimate && `Estimate ${estimate}`;
              const badge = STATUS_BADGE[phase === "paused" ? "paused" : "running"];
              const action = phase === "out" ? "Clock in" : "Switch to this";
              return (
                <li
                  key={l.id ?? "other"}
                  className={`flex min-h-14 items-center justify-between gap-3 rounded-md border px-3 py-2 ${active ? "border-ws-green-border bg-ws-green-bg" : ""}`}
                >
                  <div className="min-w-0 text-sm">
                    <p className="break-words">
                      {l.description}
                      {active && (
                        <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-medium ${badge.className}`}>{badge.label}</span>
                      )}
                    </p>
                    {detail && <p className="text-xs text-muted-foreground tabular-nums">{detail}</p>}
                  </div>
                  {!active && (
                    <button
                      type="button"
                      aria-label={`${action}: ${l.description}`}
                      onClick={() => run(() => (myActive ? switchClock(myActive.id, l.id) : clockIn(jobId, l.id)), "running", l.id)}
                      disabled={pending}
                      className="inline-flex shrink-0 items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50 pointer-coarse:min-h-11"
                    >
                      {phase === "out" && <Play className="h-4 w-4" />} {action}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-sm text-ws-red">{error}</p>}

      {entries.length > 0 && (
        <ul className="mt-4 flex flex-col gap-1 border-t pt-3 text-sm">
          {entries.map((e) => (
            <EntryRow key={e.id} entry={e} lineName={choose && e.lineId ? lineName.get(e.lineId) : undefined} pending={pending} onAdjust={(mins) => run(() => adjustEntryDuration(e.id, mins))} />
          ))}
        </ul>
      )}
    </section>
  );
}

function EntryRow({
  entry,
  lineName,
  pending,
  onAdjust,
}: {
  entry: TimeEntryView;
  lineName?: string;
  pending: boolean;
  onAdjust: (minutes: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(entry.minutes));
  const [error, setError] = useState(false);
  const badge = STATUS_BADGE[entry.status] ?? STATUS_BADGE.completed;

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-1">
      <span className="flex items-center gap-2">
        {entry.userName}
        {lineName && <span className="text-muted-foreground">{lineName}</span>}
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.className}`}>{badge.label}</span>
      </span>

      {editing ? (
        <span className="flex items-center gap-2">
          <input
            type="number"
            min={0}
            max={1440}
            value={value}
            onChange={(ev) => {
              setValue(ev.target.value);
              setError(false);
            }}
            className="w-20 rounded-md border bg-background px-2 py-1 text-right text-base md:text-sm pointer-coarse:min-h-11"
            aria-label={`Minutes for ${entry.userName}`}
            aria-invalid={error}
          />
          <span className="text-xs text-muted-foreground">min</span>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              // A blank box would count as 0 minutes.
              if (!value.trim()) return setError(true);
              onAdjust(Number(value));
              setEditing(false);
            }}
            className="rounded-md border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-50 pointer-coarse:min-h-11"
          >
            Save
          </button>
          <button type="button" onClick={() => setEditing(false)} className="text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:px-2">
            Cancel
          </button>
        </span>
      ) : (
        <span className="flex items-center gap-2">
          <span className="tabular-nums text-muted-foreground">{formatMinutes(entry.minutes)}</span>
          {entry.canAdjust && (
            <button
              type="button"
              onClick={() => {
                setValue(String(entry.minutes));
                setError(false);
                setEditing(true);
              }}
              className="-my-2 grid size-8 place-items-center text-muted-foreground transition-colors hover:text-foreground pointer-coarse:size-11"
              aria-label={`Adjust time for ${entry.userName}`}
              title="Adjust duration"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          )}
        </span>
      )}
      {editing && error && (
        <p role="alert" className="w-full text-right text-xs text-ws-red">
          Enter the minutes, or 0 if no time was worked.
        </p>
      )}
    </li>
  );
}
