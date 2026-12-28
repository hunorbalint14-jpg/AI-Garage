import { describe, expect, it } from "vitest";
import type { BookingSlot } from "@/lib/dashboard";
import { stackLanes } from "./stack-lanes";

const slot = (id: string, time: string, durationMinutes: number, travelMinutes?: number) =>
  ({
    id,
    scheduledAt: `2027-01-05T${time}:00.000Z`,
    durationMinutes,
    visit: travelMinutes ? { address: "x", travelMinutes } : null,
  }) as BookingSlot;

describe("stackLanes", () => {
  it("keeps back-to-back bookings in one lane", () => {
    expect(stackLanes([slot("b", "10:00", 60), slot("a", "09:00", 60)]).count).toBe(1);
  });

  it("gives overlapping bookings their own lane and reuses a lane once it is free", () => {
    const { lanes, count } = stackLanes([slot("a", "09:00", 120), slot("b", "09:00", 60), slot("c", "10:00", 60)]);
    expect(count).toBe(2);
    expect(lanes.get("a")).not.toBe(lanes.get("b"));
    expect(lanes.get("c")).toBe(lanes.get("b"));
  });

  it("counts the drive of a visit", () => {
    expect(stackLanes([slot("a", "09:00", 60, 30), slot("b", "10:15", 60, 30)]).count).toBe(2);
  });
});
