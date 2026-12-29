import Link from "next/link";

// Week strip (UX review §1d): 7 cells for orientation — per-day booking
// count + a 3px utilisation bar. Clicking a cell selects that day for the
// timeline below. Replaces the month grid as the default way to look around.

export type WeekDay = {
  date: string; // YYYY-MM-DD
  weekdayShort: string; // MON
  dayNum: number;
  count: number;
  utilisation: number; // 0..1
  open: boolean;
  isToday: boolean;
  selected: boolean;
  href: string;
};

export function WeekStrip({ days }: { days: WeekDay[] }) {
  return (
    <div className="grid grid-cols-7 gap-1.5">
      {days.map((d) => (
        <Link
          key={d.date}
          href={d.href}
          aria-current={d.selected ? "date" : undefined}
          className={`flex flex-col gap-1 rounded-[4px] border px-1.5 py-2 sm:px-2.5 no-underline transition-colors ${
            d.selected
              ? "border-ws-amber bg-ws-amber-bg/40"
              : d.isToday
                ? "border-ws-amber-border bg-ws-amber-bg/40 hover:border-ws-amber"
                : d.open
                  ? "border-ws-border bg-ws-card hover:border-ws-border-2"
                  : "border-dashed border-ws-border bg-ws-page"
          }`}
        >
          <span
            className={`text-xs uppercase tracking-[0.04em] ${
              d.isToday || d.selected ? "text-ws-amber" : "text-ws-text-3"
            }`}
          >
            {d.weekdayShort} {d.dayNum}
          </span>
          <span className="text-[15px] font-semibold leading-none text-ws-text">
            {d.open || d.count > 0 ? (
              <>
                {d.count}
                {!d.open && <span className="sr-only text-xs font-normal text-ws-text-3 sm:not-sr-only"> closed</span>}
              </>
            ) : (
              <span className="text-xs font-normal text-ws-text-3">
                <span className="sm:hidden" aria-hidden>–</span>
                <span className="sr-only sm:not-sr-only">closed</span>
              </span>
            )}
          </span>
          <span className="h-[3px] w-full overflow-hidden rounded-full bg-ws-hover" aria-hidden>
            {d.open && (
              <span
                className={`block h-full ${d.isToday ? "bg-ws-amber" : "bg-ws-green"}`}
                style={{ width: `${Math.round(Math.min(1, d.utilisation) * 100)}%` }}
              />
            )}
          </span>
        </Link>
      ))}
    </div>
  );
}
