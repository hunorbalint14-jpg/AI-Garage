"use server";

// Public slot-availability reads (UX review F13 foundation). Callable without
// auth — the /book widget is anonymous — so inputs are validated hard and the
// response only ever contains availability booleans for one location. Mirrors
// how /book already reads hours: admin client behind the per-location cache.

import { createAdminClient } from "@/lib/supabase/admin";
import { cachedBays, cachedLocationHours } from "@/lib/location-cache";
import { fetchVisits, holdsBayFilter } from "@/lib/bay-availability";
import { loadVisitBranch } from "@/lib/visit-fee";
import { parseWeeklyHours, APP_TZ, type SpecialHours, ukInstant } from "@/lib/business-hours";
import { computeDaySlots, addDays, type SlotDay, type SlotBooking } from "@/lib/slots";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// How far ahead the pickers may look. Generous for MOT bookings, small enough
// to bound the anonymous query window.
const MAX_DAYS_AHEAD = 120;

function todayKey(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: APP_TZ });
}

function validateInputs(locationId: string, dateISO: string, durationMinutes: number): void {
  if (!UUID_RE.test(locationId)) throw new Error("Invalid location");
  if (!DATE_RE.test(dateISO)) throw new Error("Invalid date");
  if (!Number.isFinite(durationMinutes) || durationMinutes < 5 || durationMinutes > 600) {
    throw new Error("Invalid duration");
  }
}

// Hours + bays + every active booking overlapping [start, start+days). One
// round of queries however many days the caller renders.
async function fetchSlotContext(locationId: string, startDate: string, days: number, visit: boolean) {
  const [hours, bays] = await Promise.all([
    cachedLocationHours(locationId, todayKey()),
    cachedBays(locationId),
  ]);

  const admin = createAdminClient();
  // Any booking starting up to 8h before the window could still overlap into
  // it (same generous pre-window as bay-availability); precise per-slot
  // filtering happens in computeDaySlots.
  const windowFrom = new Date(ukInstant(`${startDate}T00:00`).getTime() - 8 * 60 * 60_000);
  const windowTo = ukInstant(`${addDays(startDate, days)}T00:00`);
  const capacity = async () => {
    if (visit) {
      const [{ settings }, bookings] = await Promise.all([
        loadVisitBranch(admin, locationId),
        fetchVisits(locationId, windowFrom, windowTo),
      ]);
      return { bookings, bayCount: settings.atOnce, travelMinutes: settings.travelMinutes };
    }
    const { data } = await admin
      .from("bookings")
      .select("scheduled_at, duration_minutes, bay_id")
      .eq("location_id", locationId)
      .or(holdsBayFilter())
      .gte("scheduled_at", windowFrom.toISOString())
      .lt("scheduled_at", windowTo.toISOString());
    return { bookings: (data ?? []) as SlotBooking[], bayCount: bays.length };
  };

  return {
    ...(await capacity()),
    weekly: parseWeeklyHours(hours.weekly),
    special: hours.special.map(
      (s): SpecialHours => ({
        date: s.date,
        isClosed: s.is_closed,
        openMinute: s.open_minute,
        closeMinute: s.close_minute,
      }),
    ),
  };
}

function clampToWindow(dateISO: string): { ok: boolean } {
  const today = todayKey();
  return { ok: dateISO >= today && dateISO <= addDays(today, MAX_DAYS_AHEAD) };
}

/** 30-min slot grid for one date. Out-of-window dates come back closed. */
export async function getAvailableSlots(
  locationId: string,
  dateISO: string,
  durationMinutes: number,
  /** True for an inspection at the seller's address, which takes a mechanic and not a bay. */
  visit = false,
): Promise<SlotDay> {
  validateInputs(locationId, dateISO, durationMinutes);
  if (!clampToWindow(dateISO).ok) return { date: dateISO, open: false, slots: [] };
  const ctx = await fetchSlotContext(locationId, dateISO, 1, visit);
  return computeDaySlots({ date: dateISO, durationMinutes, ...ctx });
}

/** Seven consecutive days from startDate — one fetch for a picker's week strip. */
export async function getAvailableSlotsWeek(
  locationId: string,
  startDateISO: string,
  durationMinutes: number,
  visit = false,
): Promise<SlotDay[]> {
  validateInputs(locationId, startDateISO, durationMinutes);
  const ctx = await fetchSlotContext(locationId, startDateISO, 7, visit);
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(startDateISO, i);
    if (!clampToWindow(date).ok) return { date, open: false, slots: [] } as SlotDay;
    return computeDaySlots({ date, durationMinutes, ...ctx });
  });
}
