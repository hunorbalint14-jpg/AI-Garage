"use client";

import Link from "next/link";
import { formatMinutes } from "@/lib/time-tracking";
import { MIN_SIMILAR_JOBS, type GarageTime, type LabourSource } from "@/lib/labour-history";

export type LabourTimes = {
  garage: GarageTime | null;
  ai: { hours: number; note: string } | null;
  aiError?: string;
};

/** What to fill in first: the garage's own time when there is one, else the AI's. */
export function bestLabourTime(times: LabourTimes): { hours: number; source: LabourSource } | null {
  if (times.garage) return { hours: times.garage.hours, source: "garage" };
  if (times.ai) return { hours: times.ai.hours, source: "ai" };
  return null;
}

const optionClass = (picked: boolean) =>
  `flex flex-1 flex-col items-start gap-0.5 rounded-md border p-3 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 ${
    picked ? "border-primary bg-primary/5" : ""
  }`;

const hoursText = (h: number) => `${h} ${h === 1 ? "hour" : "hours"}`;

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });

/** The garage's own clocked time beside the AI estimate; tapping one uses its hours. */
export function LabourTimeOptions({
  times,
  source,
  onPick,
  disabled,
}: {
  times: LabourTimes;
  /** The one in use, null once the hours are typed over. */
  source: LabourSource | null;
  onPick: (hours: number, source: LabourSource) => void;
  disabled?: boolean;
}) {
  const { garage, ai, aiError } = times;
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row" role="group" aria-label="Labour time options">
        {garage && (
          <button
            type="button"
            className={optionClass(source === "garage")}
            aria-pressed={source === "garage"}
            disabled={disabled}
            onClick={() => onPick(garage.hours, "garage")}
          >
            <span>Your garage&rsquo;s time</span>
            <span className="text-base font-semibold text-foreground tabular-nums">{hoursText(garage.hours)}</span>
            <span>
              Usually {formatMinutes(garage.minutes)} over{" "}
              {garage.vehicle ? `${garage.jobCount} ${garage.vehicle} jobs` : `${garage.jobCount} jobs on different cars`}
              {garage.minMinutes !== garage.maxMinutes &&
                `, from ${formatMinutes(garage.minMinutes)} to ${formatMinutes(garage.maxMinutes)}`}
            </span>
          </button>
        )}
        {ai && (
          <button
            type="button"
            className={optionClass(source === "ai")}
            aria-pressed={source === "ai"}
            disabled={disabled}
            onClick={() => onPick(ai.hours, "ai")}
          >
            <span>AI estimate</span>
            <span className="text-base font-semibold text-foreground tabular-nums">{hoursText(ai.hours)}</span>
            <span>{ai.note}</span>
          </button>
        )}
      </div>
      {garage?.chargedHours != null && garage.hours - garage.chargedHours >= 0.25 && (
        <p className="text-xs text-ws-amber">
          You usually charge {hoursText(garage.chargedHours)} for this, but it takes {formatMinutes(garage.minutes)}.
        </p>
      )}
      {garage && (
        <p className="text-xs text-muted-foreground">
          Latest:{" "}
          {garage.recent.map((j, i) => (
            <span key={j.id}>
              {i > 0 && ", "}
              <Link href={`/staff/jobs/${j.id}`} target="_blank" className="underline">
                {j.vehicle ?? "Job"} {formatMinutes(j.minutes)}
                {j.date && ` (${shortDate(j.date)})`}
              </Link>
            </span>
          ))}
        </p>
      )}
      {!garage && (
        <p className="text-xs text-muted-foreground">
          Your garage&rsquo;s own time shows here once {MIN_SIMILAR_JOBS} similar jobs have been clocked and completed.
        </p>
      )}
      {aiError && <p role="alert" className="text-xs text-muted-foreground">No AI estimate: {aiError}</p>}
    </div>
  );
}
