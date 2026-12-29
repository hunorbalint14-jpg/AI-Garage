import type { createAdminClient } from "@/lib/supabase/admin";

/** A visit the car is booked in for, or is in the workshop for now. */
export type VehicleBooking = { at: string; here: boolean; mot: boolean; service: boolean };

type BookingRow = {
  vehicle_id: string;
  scheduled_at: string;
  status: string;
  type: string | null;
  service: { name: string; category: string | null } | null;
};

const DAY = 86_400_000;
// Categories a "servicing" job can sit under. "Air con service" isn't the car's service.
const SERVICING = new Set(["servicing", "mot", "general", ""]);

/** Which of the work we remind people about this booking takes care of. */
export function workCovered(b: Pick<BookingRow, "type" | "service">): { mot: boolean; service: boolean } {
  const category = (b.service?.category ?? "").toLowerCase();
  const name = (b.service?.name ?? b.type ?? "").toLowerCase();
  return {
    mot: category === "mot" || /\bmot\b/.test(name),
    service: category === "servicing" || (SERVICING.has(category) && /\bservic(e|ing)\b/.test(name)),
  };
}

/**
 * Bookings still to come, and cars in the workshop now, by vehicle, soonest first.
 * One left open for over two weeks is taken as forgotten, so it can't silence an MOT reminder for good.
 */
export async function fetchVehicleBookings(
  admin: ReturnType<typeof createAdminClient>,
  vehicleIds: string[],
  now = new Date(),
): Promise<Map<string, VehicleBooking[]>> {
  const found = new Map<string, VehicleBooking[]>();
  // In batches: the ids go in the request's URL, which has a size limit.
  const batches = Array.from({ length: Math.ceil(vehicleIds.length / 100) }, (_, i) =>
    admin
      .from("bookings")
      .select("vehicle_id, scheduled_at, status, type, service:services(name, category)")
      .in("vehicle_id", vehicleIds.slice(i * 100, (i + 1) * 100))
      .in("status", ["scheduled", "in_progress"])
      .gte("scheduled_at", new Date(now.getTime() - 14 * DAY).toISOString())
      .order("scheduled_at"),
  );
  for (const { data, error } of await Promise.all(batches)) {
    if (error) throw new Error(`bookings: ${error.message}`);
    for (const b of (data ?? []) as unknown as BookingRow[]) {
      const here = b.status === "in_progress";
      // Yesterday's booking that never started: they may not have come.
      if (!here && new Date(b.scheduled_at).getTime() < now.getTime() - DAY) continue;
      const list = found.get(b.vehicle_id) ?? [];
      list.push({ at: b.scheduled_at, here, ...workCovered(b) });
      found.set(b.vehicle_id, list);
    }
  }
  return found;
}

/** When the car is booked in for its MOT and its service, if it is. */
export function bookedWork(bookings: VehicleBooking[] = []): { mot: string | null; service: string | null } {
  return {
    mot: bookings.find((b) => b.mot)?.at ?? null,
    service: bookings.find((b) => b.service)?.at ?? null,
  };
}
