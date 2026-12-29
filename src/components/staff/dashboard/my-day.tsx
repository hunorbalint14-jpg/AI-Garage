import type { ReactNode } from "react";
import Link from "next/link";
import { liveActiveMinutes, formatMinutes } from "@/lib/time-tracking";
import type { DashboardStatsV2 } from "@/lib/dashboard";
import { Plate } from "@/components/staff/workshop";

type MyDayData = NonNullable<DashboardStatsV2["my_day"]>;

const BOOKING_ACCENT: Record<string, string> = {
  scheduled: "var(--muted-foreground)",
  in_progress: "var(--color-ws-amber)",
  complete: "var(--color-ws-green)",
  cancelled: "var(--color-ws-red)",
  no_show: "var(--color-ws-purple)",
};

function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });
}

// The signed-in user's own work for today: assigned bookings, open assigned
// jobs and the running/paused clock entry. Rendered before everything else so
// technicians land on their day, not the org's.
export function MyDay({
  data,
  visits,
  now,
}: {
  data: MyDayData;
  /** By booking id, for the ones at a seller's address. */
  visits: Record<string, { address: string } | null>;
  now: Date;
}) {
  const entry = data.open_entry;
  const entryMinutes = entry
    ? liveActiveMinutes(
        {
          status: entry.status,
          active_minutes: entry.active_minutes,
          segment_started_at: entry.segment_started_at,
          duration_minutes: null,
        },
        now.toISOString(),
      )
    : 0;

  return (
    <div className="mb-5 rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-[22px] py-4">
        <div>
          <h2 className="text-xs uppercase tracking-[0.04em] text-muted-foreground">
            My day
          </h2>
          <div className="mt-1 text-base font-semibold text-foreground">
            {data.bookings.length} booking{data.bookings.length !== 1 ? "s" : ""} ·{" "}
            {data.jobs.length} open job{data.jobs.length !== 1 ? "s" : ""}
          </div>
        </div>
        {entry && (
          <Link
            href={`/staff/jobs/${entry.job_id}`}
            className="flex items-center gap-2 rounded-[2px] border border-ws-amber-bg bg-[#1c1810] print:bg-ws-amber-bg px-3 py-1.5 text-xs text-ws-amber no-underline pointer-coarse:min-h-11"
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${entry.status === "running" ? "animate-pulse bg-ws-amber" : "bg-muted-foreground"}`}
            />
            <span>
              {entry.status === "running" ? "Clocked on" : "Paused"} · {formatMinutes(entryMinutes)}
              {entry.registration ? ` · ${entry.registration}` : ""} →
            </span>
          </Link>
        )}
      </div>

      {data.jobs.length === 0 && data.bookings.length === 0 && (
        <p className="px-[22px] py-5 text-sm text-muted-foreground">
          Nothing is assigned to you today.{" "}
          <Link href="/staff/jobs" className="text-foreground underline underline-offset-2">
            See all open jobs
          </Link>
        </p>
      )}

      {data.jobs.length > 0 && (
        <Section title="Your open jobs">
          {data.jobs.map((j) => (
            <Row
              key={j.id}
              href={`/staff/jobs/${j.id}`}
              registration={j.registration}
              title={j.description ?? "Untitled job"}
              sub={j.customer_name}
            />
          ))}
        </Section>
      )}

      {data.bookings.length > 0 && (
        <Section title="Booked in for you today">
          {data.bookings.map((b) => (
            <Row
              key={b.id}
              href={`/staff/bookings/${b.id}`}
              registration={b.registration}
              title={b.type.replace(/_/g, " ")}
              sub={[b.customer_name, visits[b.id] && `Visit to ${visits[b.id]!.address}`].filter(Boolean).join(" · ")}
              end={
                <>
                  <span className="block font-mono text-sm text-foreground">{timeLabel(b.scheduled_at)}</span>
                  <span className="flex items-center justify-end gap-1.5 text-xs capitalize text-muted-foreground">
                    <span
                      className="h-2 w-2 rounded-[1px]"
                      style={{ background: BOOKING_ACCENT[b.status] ?? BOOKING_ACCENT.scheduled }}
                      aria-hidden
                    />
                    {b.status.replace(/_/g, " ")}
                  </span>
                </>
              }
            />
          ))}
        </Section>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-t border-border pb-1 first:border-t-0">
      <h3 className="px-[22px] pt-3 pb-1 text-xs uppercase tracking-[0.04em] text-muted-foreground">{title}</h3>
      {children}
    </div>
  );
}

// Registration first: it's what a mechanic matches against the car in front of them.
function Row({
  href,
  registration,
  title,
  sub,
  end,
}: {
  href: string;
  registration: string | null;
  title: string;
  sub?: string | null;
  end?: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="grid min-h-12 grid-cols-[84px_1fr_auto] items-center gap-3 px-[22px] py-2 text-sm no-underline hover:bg-accent"
    >
      <span>{registration ? <Plate reg={registration} /> : <span className="text-muted-foreground">No reg</span>}</span>
      <span className="min-w-0">
        <span className="line-clamp-2 text-foreground first-letter:capitalize">{title}</span>
        {sub && <span className="block truncate text-xs text-muted-foreground">{sub}</span>}
      </span>
      {end && <span className="text-right">{end}</span>}
    </Link>
  );
}
