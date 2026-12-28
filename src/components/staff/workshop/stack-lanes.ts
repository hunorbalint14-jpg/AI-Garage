import type { BookingSlot } from "@/lib/dashboard";

/** Which lane of its row each booking is drawn in, so overlapping ones don't cover each other. */
export function stackLanes(bookings: BookingSlot[]): { lanes: Map<string, number>; count: number } {
  const lanes = new Map<string, number>();
  const laneEnds: number[] = [];
  const spans = bookings
    .map((b) => {
      const travel = (b.visit?.travelMinutes ?? 0) * 60_000;
      const at = new Date(b.scheduledAt).getTime();
      return { id: b.id, start: at - travel, end: at + b.durationMinutes * 60_000 + travel };
    })
    .sort((a, b) => a.start - b.start);
  for (const { id, start, end } of spans) {
    const free = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    const lane = free === -1 ? laneEnds.length : free;
    laneEnds[lane] = end;
    lanes.set(id, lane);
  }
  return { lanes, count: Math.max(1, laneEnds.length) };
}
