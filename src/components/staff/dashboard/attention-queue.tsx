import Link from "next/link";
import { daysToArrange, type AttentionVehicle } from "@/lib/dashboard";
import { APP_TZ } from "@/lib/business-hours";
import { Plate } from "@/components/staff/workshop";

const STATUS_BADGE = {
  overdue: { className: "border-[#5a2424] bg-[#3a1a1a] text-[#ff5b5b]", label: "OVERDUE" },
  urgent: { className: "border-[#5a4218] bg-[#3a2c14] text-[#ffb020]", label: "URGENT" },
  soon: { className: "border-[#2c4458] bg-[#1f2a35] text-[#7ec8ff]", label: "SOON" },
  booked: { className: "border-ws-green-border bg-ws-green-bg text-ws-green", label: "BOOKED" },
} as const;

function StatusBadge({ status }: { status: keyof typeof STATUS_BADGE }) {
  const s = STATUS_BADGE[status];
  return (
    <span className={`rounded-[2px] border px-1.5 py-[3px] font-mono text-[10px] tracking-[0.12em] ${s.className}`}>
      {s.label}
    </span>
  );
}

const bookedLabel = (at: string) =>
  `In ${new Date(at).toLocaleDateString("en-GB", { timeZone: APP_TZ, day: "numeric", month: "short" })}`;

export function AttentionQueue({
  vehicles,
  overdueCount,
  urgentCount,
}: {
  vehicles: AttentionVehicle[];
  overdueCount: number;
  urgentCount: number;
}) {
  return (
    <div className="rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-[22px] py-4">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
            Attention queue
          </div>
          <div className="mt-1 text-base font-semibold text-foreground">
            {overdueCount} overdue · {urgentCount} within 14d ·{" "}
            {vehicles.length - overdueCount - urgentCount} upcoming or booked
          </div>
        </div>
        <Link
          href="/staff/reminders"
          className="rounded-[2px] border border-[#3a2c14] bg-[#1c1810] px-3 py-1.5 font-mono text-[11px] text-[#ffb020] no-underline"
        >
          Send reminders →
        </Link>
      </div>

      {vehicles.length === 0 ? (
        <div className="px-[22px] py-8 text-center font-mono text-xs text-muted-foreground">
          {"// NO VEHICLES DUE WITHIN 60 DAYS"}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="grid min-w-[720px] grid-cols-[130px_1fr_1fr_100px_100px_90px] border-b border-border px-[22px] py-2.5 font-mono text-[10px] tracking-[0.12em] text-muted-foreground">
            {["REG", "CUSTOMER", "VEHICLE", "MOT", "SERVICE", "STATUS"].map((col) => (
              <span key={col}>{col}</span>
            ))}
          </div>
          {vehicles.map((v, i) => {
            const { mot: motDays, service: svcDays } = daysToArrange(v);
            const isOverdue =
              (motDays !== null && motDays < 0) || (svcDays !== null && svcDays < 0);
            const isUrgent =
              !isOverdue &&
              ((motDays !== null && motDays <= 14) || (svcDays !== null && svcDays <= 14));
            const isBooked = (v.booked?.mot || v.booked?.service) && (motDays ?? 61) > 60 && (svcDays ?? 61) > 60;
            const status = isOverdue ? "overdue" : isUrgent ? "urgent" : isBooked ? "booked" : "soon";
            const label = (days: number | null, booked?: string | null) =>
              booked ? bookedLabel(booked) : days === null ? "—" : days < 0 ? `${Math.abs(days)}d ago` : `+${days}d`;
            const motLabel = label(motDays, v.booked?.mot);
            const svcLabel = label(svcDays, v.booked?.service);
            const dueClass = (days: number | null) =>
              days !== null && days < 0
                ? "text-[#ff5b5b]"
                : days !== null && days <= 14
                ? "text-[#ffb020]"
                : "text-muted-foreground";
            return (
              <div
                key={v.id}
                className={`grid min-w-[720px] grid-cols-[130px_1fr_1fr_100px_100px_90px] items-center px-[22px] py-[11px] text-[13px] ${
                  i < vehicles.length - 1 ? "border-b border-border" : ""
                }`}
              >
                <div>
                  <Plate reg={v.registration} />
                </div>
                <div>
                  {v.customer ? (
                    <Link
                      href={`/staff/customers/${v.customer.id}`}
                      className="text-foreground no-underline"
                    >
                      {v.customer.full_name ?? "Unnamed"}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </div>
                <div className="text-muted-foreground">
                  {[v.make, v.model].filter(Boolean).join(" ") || "—"}
                </div>
                <div className={`font-mono text-xs ${dueClass(motDays)}`}>{motLabel}</div>
                <div className={`font-mono text-xs ${dueClass(svcDays)}`}>{svcLabel}</div>
                <div>
                  <StatusBadge status={status} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
