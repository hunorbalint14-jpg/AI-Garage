import { describe, it, expect } from "vitest";
import { ukDateTime, ukInstant } from "@/lib/business-hours";
import { candidateSlots, freeSlots, type SlotBooking } from "./slots";

// What a UK clock shows. June, so not the same as the server's UTC.
const time = (at: Date) => ukDateTime(at).slice(11);

describe("candidateSlots", () => {
  // Hours are minutes from midnight: 480 = 08:00, 1080 = 18:00.
  it("generates hourly slots within business hours", () => {
    const now = ukInstant("2026-06-15T06:00:00"); // before opening
    const slots = candidateSlots("2026-06-15", 480, 1080, now);
    expect(slots).toHaveLength(10); // 08..17
    expect(time(slots[0])).toBe("08:00");
    expect(time(slots[slots.length - 1])).toBe("17:00");
  });

  it("steps from a half-hour opening time", () => {
    const now = ukInstant("2026-06-15T06:00:00");
    const slots = candidateSlots("2026-06-15", 510, 750, now); // 08:30–12:30
    expect(slots.map(time)).toEqual([
      "08:30",
      "09:30",
      "10:30",
      "11:30",
    ]);
  });

  it("skips past slots plus the lead time", () => {
    const now = ukInstant("2026-06-15T10:30:00");
    const slots = candidateSlots("2026-06-15", 480, 1080, now); // lead 60min → first 12:00
    expect(time(slots[0])).toBe("12:00");
  });

  it("returns empty for a fully past day", () => {
    const now = ukInstant("2026-06-16T09:00:00");
    expect(candidateSlots("2026-06-15", 480, 1080, now)).toHaveLength(0);
  });

  it("returns empty for garbage dates", () => {
    expect(candidateSlots("not-a-date", 480, 1080)).toHaveLength(0);
  });
});

describe("freeSlots", () => {
  const at = (h: number) => new Date(`2026-06-15T${String(h).padStart(2, "0")}:00:00`);
  const booking = (h: number, bay: string | null, mins = 60): SlotBooking => ({
    scheduled_at: at(h).toISOString(),
    duration_minutes: mins,
    bay_id: bay,
  });

  it("passes everything through when no bays are defined", () => {
    const candidates = [at(9), at(10)];
    expect(freeSlots(candidates, [booking(9, "b1")], 0)).toHaveLength(2);
  });

  it("blocks a slot when all bays are occupied", () => {
    const candidates = [at(9), at(10)];
    const out = freeSlots(candidates, [booking(9, "b1")], 1);
    expect(out.map((s) => s.getHours())).toEqual([10]);
  });

  it("keeps the slot when one of two bays is free", () => {
    const candidates = [at(9)];
    expect(freeSlots(candidates, [booking(9, "b1")], 2)).toHaveLength(1);
  });

  it("counts a booking without a bay yet as using one", () => {
    const candidates = [at(9)];
    expect(freeSlots(candidates, [booking(9, null)], 1)).toHaveLength(0);
    expect(freeSlots(candidates, [booking(9, null)], 2)).toHaveLength(1);
  });

  it("respects long bookings spanning multiple slots", () => {
    const candidates = [at(9), at(10), at(11)];
    const out = freeSlots(candidates, [booking(9, "b1", 120)], 1);
    expect(out.map((s) => s.getHours())).toEqual([11]);
  });
});
