"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  STATUS_TONE,
  statusLabel,
  typeLabel,
  visitSlot,
  confirmationState,
  confirmationLabel,
  CONFIRMATION_TONE,
  type BookingRow,
} from "./booking-display";
import { DemoChip } from "@/components/staff/demo-chip";
import { WorkshopBadge } from "@/components/staff/workshop";

export type BookingListRow = BookingRow & { technicianName: string | null };

// Clickable booking list. Whole row (desktop) / card (mobile) opens the
// booking — the old table only offered a small "View" link at the far right,
// and forced a 700px horizontal scroll on phones.
export function BookingTable({ rows }: { rows: BookingListRow[] }) {
  const router = useRouter();
  const go = (id: string) => router.push(`/staff/bookings/${id}`);

  const fmtDateTime = (iso: string) =>
    new Date(iso).toLocaleString("en-GB", {
      timeZone: "Europe/London",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });

  return (
    <>
      {/* Desktop table (sm and up) */}
      <div className="hidden sm:block overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[700px] text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="px-4 py-2 font-medium">Date &amp; time</th>
              <th className="px-4 py-2 font-medium">Customer</th>
              <th className="px-4 py-2 font-medium">Vehicle</th>
              <th className="px-4 py-2 font-medium">Type</th>
              <th className="px-4 py-2 font-medium">Technician</th>
              <th className="px-4 py-2 font-medium">Duration</th>
              <th className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr
                key={b.id}
                onClick={() => go(b.id)}
                className="border-t cursor-pointer transition-colors hover:bg-muted/40"
              >
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <Link href={`/staff/bookings/${b.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">
                    {fmtDateTime(b.scheduled_at)}
                  </Link>
                </td>
                <td className="px-4 py-2.5">
                  {b.customer?.full_name ?? "—"} {b.is_demo && <DemoChip />}
                </td>
                <td className="px-4 py-2.5 font-mono whitespace-nowrap">{b.vehicle?.registration ?? "—"}</td>
                <td className="px-4 py-2.5">
                  {typeLabel(b.type)}
                  <VisitLine booking={b} />
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">{b.technicianName ?? "—"}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{b.duration_minutes} min</td>
                <td className="px-4 py-2.5">
                  <StatusPill status={b.status} />
                  <ConfirmationPill booking={b} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards (below sm) */}
      <ul className="sm:hidden flex flex-col gap-2">
        {rows.map((b) => (
          <li key={b.id}>
            <button
              onClick={() => go(b.id)}
              className="w-full rounded-lg border bg-card p-3 text-left transition-colors active:bg-muted/40"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium">{fmtDateTime(b.scheduled_at)}</span>
                <span className="flex items-center gap-1">
                  <StatusPill status={b.status} />
                  <ConfirmationPill booking={b} />
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-2 text-sm">
                <span>
                  {b.customer?.full_name ?? "—"} {b.is_demo && <DemoChip />}
                </span>
                {b.vehicle?.registration && (
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-medium">
                    {b.vehicle.registration}
                  </span>
                )}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {typeLabel(b.type)} · {b.duration_minutes} min
                {b.technicianName ? ` · ${b.technicianName}` : ""}
                <VisitLine booking={b} />
              </div>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function VisitLine({ booking }: { booking: BookingRow }) {
  const visit = visitSlot(booking);
  return visit && <span className="block text-xs text-muted-foreground">Visit to {visit.address}</span>;
}

function StatusPill({ status }: { status: string }) {
  return (
    <WorkshopBadge tone={STATUS_TONE[status] ?? "neutral"} className="shrink-0">
      {statusLabel(status)}
    </WorkshopBadge>
  );
}

function ConfirmationPill({ booking }: { booking: BookingRow }) {
  const state = confirmationState(booking);
  if (!state) return null;
  return (
    <WorkshopBadge tone={CONFIRMATION_TONE[state]} className="ml-1 shrink-0">
      {confirmationLabel(state)}
    </WorkshopBadge>
  );
}
