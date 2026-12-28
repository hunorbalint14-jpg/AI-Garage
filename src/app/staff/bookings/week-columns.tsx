import Link from "next/link";
import { STATUS_DOT, statusLabel, typeLabel, type BookingRow } from "./booking-display";
import { instantTimeLabel } from "./calendar-grid";
import type { WeekDay } from "./week-strip";

// The week at a glance: one column per day, stacked on a phone.
export function WeekColumns({ days }: { days: (WeekDay & { bookings: BookingRow[] })[] }) {
  return (
    <div className="grid gap-2 md:grid-cols-7">
      {days.map((d) => (
        <section
          key={d.date}
          aria-label={`${d.weekdayShort} ${d.dayNum}`}
          className={`flex min-w-0 flex-col gap-1.5 rounded-md border bg-ws-card p-2 md:min-h-[320px] ${
            d.isToday ? "border-ws-amber-border" : "border-ws-border"
          }`}
        >
          <Link href={d.href} className="flex items-baseline justify-between gap-1 rounded-[3px] px-1 py-1 no-underline hover:bg-ws-hover">
            <span className={`text-sm font-semibold ${d.isToday ? "text-ws-amber" : "text-ws-text"}`}>
              {d.weekdayShort} {d.dayNum}
            </span>
            <span className="text-xs text-ws-text-2">
              {d.open ? `${Math.round(d.utilisation * 100)}% full` : "Closed"}
            </span>
          </Link>
          {d.bookings.map((b) => (
            <Link
              key={b.id}
              href={`/staff/bookings/${b.id}`}
              className={`flex min-w-0 flex-col gap-0.5 rounded-[3px] border border-ws-border bg-ws-hover px-2 py-1.5 text-xs text-ws-text-2 no-underline hover:border-ws-text-3 ${
                b.status === "cancelled" ? "line-through opacity-80" : ""
              }`}
            >
              <span className="flex items-center gap-1.5 font-semibold text-ws-text">
                <span role="img" aria-label={statusLabel(b.status)} title={statusLabel(b.status)} className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[b.status] ?? STATUS_DOT.scheduled}`} />
                {instantTimeLabel(b.scheduled_at)}
                {b.vehicle && <span className="truncate font-mono">{b.vehicle.registration}</span>}
              </span>
              <span className="truncate">{b.customer?.full_name ?? "No customer"}</span>
              <span className="truncate">{typeLabel(b.type)}</span>
            </Link>
          ))}
          <Link
            href={`/staff/bookings/new?date=${d.date}`}
            aria-label={`New booking on ${d.weekdayShort} ${d.dayNum}`}
            className="mt-auto rounded-[3px] px-1 py-1.5 text-center text-xs text-ws-text-2 no-underline hover:bg-ws-hover hover:text-ws-text"
          >
            + Add
          </Link>
        </section>
      ))}
    </div>
  );
}
