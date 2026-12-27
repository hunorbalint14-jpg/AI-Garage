// Bookable-slot computation for a branch: opening hours (weekly + special
// overrides) intersected with bay occupancy on a 30-minute grid. Pure logic —
// the getAvailableSlots/getAvailableSlotsWeek server actions in
// slots-actions.ts do the IO and feed this. Consumed by the customer portal's
// reschedule flow and the public booking widget (UX review F13).
//
// Time convention: slot times are naive garage wall-clock strings ("HH:mm" on
// a "YYYY-MM-DD"). Instants are built with `new Date("YYYY-MM-DDTHH:mm")` —
// the same server-local parse the booking submit path uses for scheduledAt
// (see src/app/book/actions.ts) — so slot occupancy and the final capacity
// guard agree with how bookings are actually stored.

import {
  resolveHoursForDate,
  formatDayHours,
  minutesToLabel,
  type WeeklyHours,
  type SpecialHours,
} from "@/lib/business-hours";

export const SLOT_STEP_MINUTES = 30;

export type Slot = { time: string; available: boolean };

export type SlotDay = {
  date: string; // "YYYY-MM-DD"
  open: boolean;
  openLabel?: string; // "08:00–18:00" when open
  slots: Slot[];
};

export type SlotBooking = {
  scheduled_at: string; // ISO instant as stored on bookings
  duration_minutes: number | null;
  bay_id: string | null;
};

export type VisitBooking = { scheduled_at: string; duration_minutes: number | null; visit_travel_minutes: number | null };

/** A visit keeps the mechanic busy for the drive there and back too. */
export function visitsAsBusyTimes(visits: VisitBooking[]): SlotBooking[] {
  return visits.map((v) => {
    const travel = v.visit_travel_minutes ?? 0;
    return {
      scheduled_at: new Date(new Date(v.scheduled_at).getTime() - travel * 60_000).toISOString(),
      duration_minutes: (v.duration_minutes ?? 60) + 2 * travel,
      bay_id: null,
    };
  });
}

// Instant (epoch ms) of a naive local date + minute-of-day, using the same
// parse rules as the booking submit path.
export function slotInstant(date: string, minute: number): number {
  return new Date(`${date}T${minutesToLabel(minute)}`).getTime();
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Bays in use at some point between start and end (epoch ms). Online bookings
 * have no bay until staff pick one, so those count as the most that overlap at
 * once: two one after the other can share a bay.
 */
export function occupiedBayCount(start: number, end: number, bookings: SlotBooking[]): number {
  const overlapping = bookings
    .map((b) => {
      const from = new Date(b.scheduled_at).getTime();
      return { bay: b.bay_id, from, to: from + (b.duration_minutes ?? 60) * 60_000 };
    })
    .filter((b) => rangesOverlap(start, end, b.from, b.to));
  const assigned = new Set(overlapping.flatMap((b) => b.bay ?? []));
  const unassigned = overlapping.filter((b) => !b.bay);
  const peak = Math.max(
    0,
    ...unassigned.map(({ from }) => {
      const at = Math.max(from, start);
      return unassigned.filter((b) => b.from <= at && at < b.to).length;
    }),
  );
  return assigned.size + peak;
}

// A slot is unavailable when every bay is occupied for the full service
// duration. A location with no bays defined never blocks.
function slotAvailable(
  start: number,
  durationMinutes: number,
  bookings: SlotBooking[],
  bayCount: number,
): boolean {
  if (bayCount === 0) return true;
  const end = start + durationMinutes * 60_000;
  return occupiedBayCount(start, end, bookings) < bayCount;
}

// One day's slot grid. `now` exists for tests; production callers omit it.
export function computeDaySlots(args: {
  date: string;
  weekly: WeeklyHours;
  special: SpecialHours[];
  bookings: SlotBooking[];
  bayCount: number;
  durationMinutes: number;
  /** For a visit: the drive each way also has to fit in the day. */
  travelMinutes?: number;
  now?: Date;
}): SlotDay {
  const { date, weekly, special, bookings, bayCount, durationMinutes, travelMinutes = 0 } = args;
  const resolved = resolveHoursForDate(weekly, special, date);
  if (!resolved.open || !resolved.hours) {
    return { date, open: false, slots: [] };
  }

  const nowMs = (args.now ?? new Date()).getTime();
  const slots: Slot[] = [];
  // Slot must FIT before close: last start ≤ close − duration.
  for (
    let minute = resolved.hours.open;
    minute + durationMinutes + travelMinutes <= resolved.hours.close;
    minute += SLOT_STEP_MINUTES
  ) {
    if (minute - travelMinutes < resolved.hours.open) continue;
    const start = slotInstant(date, minute);
    if (start <= nowMs) continue; // never offer past times (today)
    slots.push({
      time: minutesToLabel(minute),
      available: slotAvailable(start - travelMinutes * 60_000, durationMinutes + 2 * travelMinutes, bookings, bayCount),
    });
  }

  return { date, open: true, openLabel: formatDayHours(resolved.hours), slots };
}

// "YYYY-MM-DD" + n days (calendar arithmetic on the date parts).
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(y, (m ?? 1) - 1, (d ?? 1) + days);
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${dt.getFullYear()}-${mm}-${dd}`;
}
