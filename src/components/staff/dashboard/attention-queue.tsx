import Link from "next/link";
import { DUE_TEXT_CLASS, dueUrgency } from "@/lib/customer-insights";
import { daysToArrange, dueLabel, type AttentionVehicle } from "@/lib/dashboard";
import { APP_TZ } from "@/lib/business-hours";
import { Plate } from "@/components/staff/workshop";

const STATUS_BADGE = {
  overdue: { className: "border-ws-red-border bg-ws-red-bg text-ws-red", label: "OVERDUE" },
  urgent: { className: "border-ws-amber-border bg-ws-amber-bg text-ws-amber", label: "URGENT" },
  soon: { className: "border-ws-blue-border bg-ws-blue-bg text-ws-blue", label: "SOON" },
  booked: { className: "border-ws-green-border bg-ws-green-bg text-ws-green", label: "BOOKED" },
} as const;

function StatusBadge({ status }: { status: keyof typeof STATUS_BADGE }) {
  const s = STATUS_BADGE[status];
  return (
    <span className={`rounded-[2px] border px-1.5 py-[3px] text-xs tracking-[0.04em] ${s.className}`}>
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

const SHOWN = 20;

export function AttentionQueue({
  vehicles,
  overdueCount,
  urgentCount,
}: {
  /** Every car due, most urgent first. */
  vehicles: AttentionVehicle[];
  overdueCount: number;
  urgentCount: number;
}) {
  const rows = vehicles.slice(0, SHOWN).map((v) => {
    const { mot: motDays, service: svcDays } = daysToArrange(v);
    const isOverdue = (motDays !== null && motDays < 0) || (svcDays !== null && svcDays < 0);
    const isUrgent =
      !isOverdue && ((motDays !== null && motDays <= 14) || (svcDays !== null && svcDays <= 14));
    const isBooked = (v.booked?.mot || v.booked?.service) && (motDays ?? 61) > 60 && (svcDays ?? 61) > 60;
    const status: keyof typeof STATUS_BADGE = isOverdue ? "overdue" : isUrgent ? "urgent" : isBooked ? "booked" : "soon";
    const due = (days: number | null, booked?: string | null) => ({
      label: booked ? bookedLabel(booked) : dueLabel(days),
      className: DUE_TEXT_CLASS[dueUrgency(days)],
    });
    return {
      v,
      car: [v.make, v.model].filter(Boolean).join(" "),
      mot: due(motDays, v.booked?.mot),
      service: due(svcDays, v.booked?.service),
      status,
    };
  });

  return (
    <div className="rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-[22px] py-4">
        <div>
          <h2 className="text-xs uppercase tracking-[0.04em] text-muted-foreground">
            Attention queue
          </h2>
          <div className="mt-1 text-base font-semibold text-foreground">
            {overdueCount} overdue · {urgentCount} within 14 days ·{" "}
            {vehicles.length - overdueCount - urgentCount} upcoming or booked
          </div>
        </div>
        <Link
          href="/staff/reminders"
          className="inline-flex items-center rounded-[2px] border border-border px-3 py-1.5 text-xs text-muted-foreground no-underline transition-colors hover:text-foreground pointer-coarse:min-h-11"
        >
          Send reminders →
        </Link>
      </div>

      {vehicles.length === 0 ? (
        <div className="px-[22px] py-8 text-center text-xs text-muted-foreground">
          No cars due in the next 60 days
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[640px] table-fixed text-left text-sm">
              <thead className="border-b border-border text-xs tracking-[0.04em] text-muted-foreground">
                <tr>
                  {COLUMNS.map(([name, width]) => (
                    <th key={name} scope="col" className={`py-2.5 font-normal first:pl-[22px] last:pr-[22px] ${width}`}>
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ v, car, mot, service, status }) => (
                  <tr key={v.id} className="border-b border-border last:border-b-0">
                    <th scope="row" className="py-[11px] pl-[22px] font-normal">
                      <Plate reg={v.registration} />
                    </th>
                    <td>
                      {v.customer ? (
                        <Link
                          href={`/staff/customers/${v.customer.id}`}
                          className="text-foreground no-underline pointer-coarse:block pointer-coarse:py-3"
                        >
                          {v.customer.full_name ?? "Unnamed"}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="text-muted-foreground">{car || "—"}</td>
                    <td className={`text-xs ${mot.className}`}>{mot.label}</td>
                    <td className={`text-xs ${service.className}`}>{service.label}</td>
                    <td className="pr-[22px]">
                      <StatusBadge status={status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Phone: the table would cut off the dates and status */}
          <ul className="divide-y divide-border md:hidden">
            {rows.map(({ v, car, mot, service, status }) => {
              const card = (
                <>
                  <span className="flex items-center justify-between gap-3">
                    <Plate reg={v.registration} />
                    <StatusBadge status={status} />
                  </span>
                  <span className="mt-2 block text-sm text-foreground">{v.customer ? (v.customer.full_name ?? "Unnamed") : "No customer"}</span>
                  {car && <span className="block text-xs text-muted-foreground">{car}</span>}
                  <span className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
                    <span className="text-muted-foreground">
                      MOT <span className={mot.className}>{mot.label}</span>
                    </span>
                    <span className="text-muted-foreground">
                      Service <span className={service.className}>{service.label}</span>
                    </span>
                  </span>
                </>
              );
              return (
                <li key={v.id}>
                  {v.customer ? (
                    <Link href={`/staff/customers/${v.customer.id}`} className="block px-[22px] py-3 no-underline active:bg-accent">
                      {card}
                    </Link>
                  ) : (
                    <div className="px-[22px] py-3">{card}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {vehicles.length > SHOWN && (
            <p className="border-t border-border px-[22px] py-3 text-xs text-muted-foreground">
              Showing the {SHOWN} most urgent of {vehicles.length} cars.
            </p>
          )}
        </>
      )}
    </div>
  );
}
