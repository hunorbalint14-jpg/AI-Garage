import { createAdminClient } from "@/lib/supabase/admin";
import { cachedBays } from "@/lib/location-cache";
import { occupiedBayCount, visitsAsBusyTimes, type VisitBooking } from "@/lib/slots";

// For .or() on bookings: the ones that hold their slot. An unpaid booking holds
// it for 30 minutes; nothing cleans up the abandoned ones.
// shortcut: someone who pays after that can land on a slot that has since been
// taken, end the Stripe session at 30 minutes if garages see it happen.
export function holdsSlotFilter(): string {
  const cutoff = new Date(Date.now() - 30 * 60_000).toISOString();
  return `status.in.(scheduled,in_progress),and(status.eq.payment_pending,created_at.gt.${cutoff})`;
}

/** The ones that also take up a bay: not a visit to a seller. */
export function holdsBayFilter(): string {
  return `and(visit_postcode.is.null,or(${holdsSlotFilter()}))`;
}

/**
 * Save an online booking if there's still room, checked and saved in one step
 * so two people can't take the last bay. `atOnce` is how many visits the branch
 * can be out on. Staff bookings don't use this: staff may overbook.
 */
export async function bookSlot(
  admin: ReturnType<typeof createAdminClient>,
  booking: Record<string, unknown>,
  atOnce = 1,
): Promise<{ id: string; error?: never; full?: never } | { id?: never; error: string; full?: true }> {
  const { data, error } = await admin.rpc("book_slot", { p_booking: booking, p_at_once: atOnce });
  if (error) return { error: error.message };
  if (!data) return { error: SLOT_TAKEN, full: true };
  return { id: data as string };
}

export const SLOT_TAKEN = "Someone has just taken that time. Please pick another time.";

type OverlapRow = {
  id: string;
  bay_id: string | null;
  scheduled_at: string;
  duration_minutes: number;
};

function rangesOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

// Returns all active bookings at this location whose time window overlaps
// [scheduledAt, scheduledAt + durationMinutes). Caller filters/aggregates.
async function fetchOverlappingBookings(args: {
  locationId: string;
  scheduledAt: string;
  durationMinutes: number;
  excludeBookingId?: string | null;
}): Promise<OverlapRow[]> {
  const admin = createAdminClient();
  const newStart = new Date(args.scheduledAt).getTime();
  const newEnd = newStart + args.durationMinutes * 60_000;

  // Pull a generous window — any booking starting up to 8h before the new
  // start could still overlap with a long duration. Filter precisely in JS.
  const windowFromIso = new Date(newStart - 8 * 60 * 60_000).toISOString();
  const windowToIso = new Date(newEnd).toISOString();

  let query = admin
    .from("bookings")
    .select("id, bay_id, scheduled_at, duration_minutes")
    .eq("location_id", args.locationId)
    .or(holdsBayFilter())
    .gte("scheduled_at", windowFromIso)
    .lt("scheduled_at", windowToIso);

  if (args.excludeBookingId) {
    query = query.neq("id", args.excludeBookingId);
  }

  const { data, error } = await query;
  // Not "no bookings": that would make every bay look free.
  if (error) throw new Error(`bookings lookup failed: ${error.message}`);
  const rows = (data ?? []) as OverlapRow[];

  return rows.filter((r) => {
    const rStart = new Date(r.scheduled_at).getTime();
    const rEnd = rStart + (r.duration_minutes ?? 60) * 60_000;
    return rangesOverlap(newStart, newEnd, rStart, rEnd);
  });
}

// True if the bay is free for the requested window. A null bay_id on an
// existing booking does not block the bay (it's unassigned).
export async function isBayFreeAt(args: {
  locationId: string;
  bayId: string;
  scheduledAt: string;
  durationMinutes: number;
  excludeBookingId?: string | null;
}): Promise<boolean> {
  const overlapping = await fetchOverlappingBookings({
    locationId: args.locationId,
    scheduledAt: args.scheduledAt,
    durationMinutes: args.durationMinutes,
    excludeBookingId: args.excludeBookingId,
  });
  return !overlapping.some((r) => r.bay_id === args.bayId);
}

// Capacity check: does the location have at least one bay free for this
// window? If the location has no bays defined at all we return `available:
// true` so legacy locations that don't manage bays keep working.
export async function bayCapacityAt(args: {
  locationId: string;
  scheduledAt: string;
  durationMinutes: number;
  excludeBookingId?: string;
}): Promise<{
  available: boolean;
  totalBays: number;
  occupiedBays: number;
  freeBays: number;
}> {
  // Cached — the widget's slot checks were a bay-count query per interaction.
  const bayCount = (await cachedBays(args.locationId)).length;
  if (bayCount === 0) {
    return { available: true, totalBays: 0, occupiedBays: 0, freeBays: 0 };
  }

  const overlapping = await fetchOverlappingBookings({
    locationId: args.locationId,
    scheduledAt: args.scheduledAt,
    durationMinutes: args.durationMinutes,
    excludeBookingId: args.excludeBookingId,
  });
  const start = new Date(args.scheduledAt).getTime();
  const occupied = occupiedBayCount(start, start + args.durationMinutes * 60_000, overlapping);
  return {
    available: occupied < bayCount,
    totalBays: bayCount,
    // Staff can book more in than there are bays.
    occupiedBays: Math.min(occupied, bayCount),
    freeBays: Math.max(0, bayCount - occupied),
  };
}

/** Every visit that could touch the days between from and to, as busy time with the drive included. */
export async function fetchVisits(locationId: string, from: Date, to: Date, excludeBookingId?: string) {
  const admin = createAdminClient();
  const pad = 15 * 60 * 60_000; // 12h of work and 3h of driving, the most there can be
  let query = admin
    .from("bookings")
    .select("scheduled_at, duration_minutes, visit_travel_minutes")
    .eq("location_id", locationId)
    .not("visit_postcode", "is", null)
    .or(holdsSlotFilter())
    .gte("scheduled_at", new Date(from.getTime() - pad).toISOString())
    .lt("scheduled_at", new Date(to.getTime() + pad).toISOString());
  if (excludeBookingId) query = query.neq("id", excludeBookingId);
  const { data, error } = await query;
  if (error) throw new Error(`visits lookup failed: ${error.message}`);
  return visitsAsBusyTimes((data ?? []) as VisitBooking[]);
}

/** Is a mechanic free to go out? Counts visits, not bays. */
export async function visitSlotFree(args: {
  locationId: string;
  scheduledAt: string;
  durationMinutes: number;
  travelMinutes: number;
  atOnce: number;
  excludeBookingId?: string;
}): Promise<boolean> {
  const start = new Date(args.scheduledAt).getTime() - args.travelMinutes * 60_000;
  const end = start + (args.durationMinutes + 2 * args.travelMinutes) * 60_000;
  const visits = await fetchVisits(args.locationId, new Date(start), new Date(end), args.excludeBookingId);
  return occupiedBayCount(start, end, visits) < args.atOnce;
}
