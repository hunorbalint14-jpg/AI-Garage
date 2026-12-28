import { describe, it, expect } from "vitest";
import { computeNextRunAt, formatSchedule } from "./schedule";

const next = (...args: Parameters<typeof computeNextRunAt>) => computeNextRunAt(...args).toISOString();

describe("computeNextRunAt", () => {
  it("runs a daily task at the UK hour, winter and summer", () => {
    expect(next("daily", 9, null, new Date("2027-01-10T08:45:33Z"))).toBe("2027-01-10T09:00:00.000Z");
    expect(next("daily", 9, null, new Date("2027-06-10T07:00:00Z"))).toBe("2027-06-10T08:00:00.000Z");
  });

  it("moves to tomorrow once the hour has started", () => {
    expect(next("daily", 9, null, new Date("2027-06-10T08:00:00Z"))).toBe("2027-06-11T08:00:00.000Z");
  });

  it("keeps the same UK hour when the clocks change", () => {
    expect(next("daily", 9, null, new Date("2027-03-27T09:00:00Z"))).toBe("2027-03-28T08:00:00.000Z");
    expect(next("daily", 9, null, new Date("2027-10-30T08:00:00Z"))).toBe("2027-10-31T09:00:00.000Z");
  });

  it("uses the UK date just after midnight in summer", () => {
    // 23:30 UTC on Thursday 10 June is already Friday in the UK.
    expect(next("daily", 0, null, new Date("2027-06-10T23:30:00Z"))).toBe("2027-06-11T23:00:00.000Z");
    expect(next("weekly", 9, 5, new Date("2027-06-10T23:30:00Z"))).toBe("2027-06-11T08:00:00.000Z");
  });

  it("weekly: later today, or a week on when the hour has passed", () => {
    // 2026-06-01 is a Monday.
    expect(next("weekly", 15, 1, new Date("2026-06-01T07:00:00Z"))).toBe("2026-06-01T14:00:00.000Z");
    expect(next("weekly", 9, 1, new Date("2026-06-01T14:00:00Z"))).toBe("2026-06-08T08:00:00.000Z");
    expect(next("weekly", 9, 5, new Date("2026-06-01T07:00:00Z"))).toBe("2026-06-05T08:00:00.000Z");
  });
});

describe("formatSchedule", () => {
  it("daily", () => {
    expect(formatSchedule("daily", 9, null)).toBe("Daily at 09:00");
  });

  it("weekly with day", () => {
    expect(formatSchedule("weekly", 8, 1)).toBe("Weekly on Mon at 08:00");
  });

  it("weekly defaults to Mon when dayOfWeek is null", () => {
    expect(formatSchedule("weekly", 8, null)).toBe("Weekly on Mon at 08:00");
  });
});
