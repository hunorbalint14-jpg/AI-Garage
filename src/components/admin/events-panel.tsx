import type { EventSeverity, EventSource, PlatformEvent } from "@/lib/platform/events";

const DOT: Record<EventSeverity, string> = {
  success: "bg-[#5fdd9d]",
  info: "bg-[#7aa2ff]",
  warn: "bg-[#f5c451]",
  error: "bg-[#ff7b7b]",
};

const SRC_TEXT: Record<EventSource, string> = {
  cron: "text-[#9aa1ad]",
  webhook: "text-[#9aa1ad]",
  incident: "text-[#ff9b9b]",
  alert: "text-[#f5c451]",
};

function clock(iso: string): string {
  const d = new Date(iso);
  const sameDay = new Date().toDateString() === d.toDateString();
  return sameDay
    ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function EventsPanel({ events }: { events: PlatformEvent[] }) {
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">What happened</h2>
        <span className="text-[11px] text-[#8b93a1]">last 24 hours</span>
      </div>
      <div className="overflow-hidden rounded-xl border border-[#23272f] bg-[#15181d]">
        {events.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-[#8b93a1]">
            Nothing in the last 24 hours.
          </div>
        ) : (
          events.map((e) => (
            <div key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t border-[#23272f] px-4 py-2 first:border-t-0">
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#8b93a1]">{clock(e.at)}</span>
              <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[e.severity]}`}>
                <span className="sr-only">{e.severity}</span>
              </span>
              <span className={`w-16 shrink-0 text-[11px] ${SRC_TEXT[e.source]}`}>{e.source}</span>
              <span className="min-w-0 break-words sm:flex-1 max-sm:order-last max-sm:basis-full text-[12.5px] text-[#c7ccd4]">{e.message}</span>
              {e.tenant && <span className="shrink-0 text-[11px] text-[#8b93a1]">{e.tenant}</span>}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
