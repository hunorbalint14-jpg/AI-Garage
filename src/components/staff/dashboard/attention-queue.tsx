import Link from "next/link";
import { DUE_TEXT_CLASS, dueUrgency } from "@/lib/customer-insights";
import { daysToArrange, dueLabel, type AttentionVehicle } from "@/lib/dashboard";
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
    <span className={`rounded-[2px] border px-1.5 py-[3px] font-mono text-xs tracking-[0.04em] ${s.className}`}>
      {s.label}
    </span>
  );
}

// Name and width; the two without a width share what's left.
const COLUMNS = [
  ["REG", "w-[152px]"],
  ["CUSTOMER", ""],
  ["VEHICLE", ""],
  ["MOT", "w-[100px]"],
  ["SERVICE", "w-[100px]"],
  ["STATUS", "w-[112px]"],
];

const bookedLabel = (at: string) =>
  `Booked ${new Date(at).toLocaleDateString("en-GB", { timeZone: APP_TZ, day: "numeric", month: "short" })}`;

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
          <h2 className="font-mono text-xs uppercase tracking-[0.04em] text-muted-foreground">
            Attention queue
          </h2>
          <div className="mt-1 text-base font-semibold text-foreground">
            {overdueCount} overdue · {urgentCount} within 14 days ·{" "}
            {vehicles.length - overdueCount - urgentCount} upcoming or booked
          </div>
        </div>
        <Link
          href="/staff/reminders"
          className="rounded-[2px] border border-border px-3 py-1.5 font-mono text-xs text-muted-foreground no-underline transition-colors hover:text-foreground"
        >
          Send reminders →
        </Link>
      </div>

      {vehicles.length === 0 ? (
        <div className="px-[22px] py-8 text-center font-mono text-xs text-muted-foreground">
          No cars due in the next 60 days
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] table-fixed text-left text-sm">
            <thead className="border-b border-border font-mono text-xs tracking-[0.04em] text-muted-foreground">
              <tr>
                {COLUMNS.map(([name, width]) => (
                  <th key={name} scope="col" className={`py-2.5 font-normal first:pl-[22px] last:pr-[22px] ${width}`}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {vehicles.map((v) => {
                const { mot: motDays, service: svcDays } = daysToArrange(v);
                const isOverdue =
                  (motDays !== null && motDays < 0) || (svcDays !== null && svcDays < 0);
                const isUrgent =
                  !isOverdue &&
                  ((motDays !== null && motDays <= 14) || (svcDays !== null && svcDays <= 14));
                const isBooked = (v.booked?.mot || v.booked?.service) && (motDays ?? 61) > 60 && (svcDays ?? 61) > 60;
                const status = isOverdue ? "overdue" : isUrgent ? "urgent" : isBooked ? "booked" : "soon";
                const label = (days: number | null, booked?: string | null) =>
                  booked ? bookedLabel(booked) : dueLabel(days);
                const motLabel = label(motDays, v.booked?.mot);
                const svcLabel = label(svcDays, v.booked?.service);
                return (
                  <tr key={v.id} className="border-b border-border last:border-b-0">
                    <th scope="row" className="py-[11px] pl-[22px] font-normal">
                      <Plate reg={v.registration} />
                    </th>
                    <td>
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
                    </td>
                    <td className="text-muted-foreground">
                      {[v.make, v.model].filter(Boolean).join(" ") || "—"}
                    </td>
                    <td className={`font-mono text-xs ${DUE_TEXT_CLASS[dueUrgency(motDays)]}`}>{motLabel}</td>
                    <td className={`font-mono text-xs ${DUE_TEXT_CLASS[dueUrgency(svcDays)]}`}>{svcLabel}</td>
                    <td className="pr-[22px]">
                      <StatusBadge status={status} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
