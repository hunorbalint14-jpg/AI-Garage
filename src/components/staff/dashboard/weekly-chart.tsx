import { fmtGBP } from "@/lib/dashboard";

// "£1.2k": seven full amounts don't fit side by side.
const shortGBP = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", notation: "compact" });

export function WeeklyChart({
  days,
}: {
  days: { label: string; revenue: number; isToday: boolean; isFuture: boolean }[];
}) {
  if (days.every((d) => d.revenue === 0)) {
    return <p className="text-sm text-muted-foreground">No payments yet this week</p>;
  }
  const maxRev = Math.max(...days.map((d) => d.revenue), 1);
  const chartH = 120;
  return (
    <div className="flex items-end gap-2.5 text-xs tabular-nums text-muted-foreground">
      {days.map((day) => (
        <div key={day.label} className="flex min-w-0 flex-1 flex-col items-center gap-1">
          {day.revenue > 0 && (
            <span className="whitespace-nowrap" title={fmtGBP(day.revenue)}>
              {shortGBP.format(day.revenue).toLowerCase()}
            </span>
          )}
          {/* High-contrast mode drops normal backgrounds, so name a system colour. */}
          <div
            className={`w-full rounded-[2px] forced-colors:bg-[CanvasText] ${day.isToday ? "bg-ws-plate" : day.isFuture ? "bg-ws-border" : "bg-ws-border-2"}`}
            style={{ height: Math.max((day.revenue / maxRev) * chartH, day.revenue > 0 ? 4 : 2) }}
          />
          <span className={day.isToday ? "font-semibold text-foreground" : ""}>{day.label}</span>
        </div>
      ))}
    </div>
  );
}
