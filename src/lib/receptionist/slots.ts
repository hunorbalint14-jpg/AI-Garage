// Pure slot maths for the receptionist's availability tool. No DB imports —
// the tool layer fetches bookings/bays once per day and feeds them in.

import { occupiedBayCount, type SlotBooking } from "@/lib/slots";
import { ukInstant } from "@/lib/business-hours";

export type { SlotBooking };

// Candidate start times for a date within the day's open hours (minutes from
// midnight), stepped hourly from the opening time, skipping anything in the past
// (with a small lead so the agent never offers "now").
export function candidateSlots(
  date: string, // YYYY-MM-DD
  openMinute: number,
  closeMinute: number,
  now: Date = new Date(),
  minLeadMinutes = 60,
  stepMinutes = 60,
): Date[] {
  const slots: Date[] = [];
  const earliest = now.getTime() + minLeadMinutes * 60_000;
  for (let m = openMinute; m < closeMinute; m += stepMinutes) {
    const hh = String(Math.floor(m / 60)).padStart(2, "0");
    const mm = String(m % 60).padStart(2, "0");
    const slot = ukInstant(`${date}T${hh}:${mm}`);
    if (isNaN(slot.getTime())) return [];
    if (slot.getTime() >= earliest) slots.push(slot);
  }
  return slots;
}

// Which candidate slots still have a free bay. Zero bays defined means the
// location doesn't manage capacity, so everything is available.
export function freeSlots(
  candidates: Date[],
  bookings: SlotBooking[],
  bayCount: number,
  durationMinutes = 60,
): Date[] {
  if (bayCount === 0) return candidates;
  return candidates.filter((slot) => {
    const start = slot.getTime();
    return occupiedBayCount(start, start + durationMinutes * 60_000, bookings) < bayCount;
  });
}

export function formatSlotLabel(slot: Date): string {
  return slot.toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
