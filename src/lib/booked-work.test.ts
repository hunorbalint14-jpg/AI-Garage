import { describe, expect, it } from "vitest";
import { fetchVehicleBookings, workCovered } from "./booked-work";

describe("workCovered", () => {
  it.each([
    ["MOT test", "mot", { mot: true, service: false }],
    ["Full service", "servicing", { mot: false, service: true }],
    ["MOT and full service", "mot", { mot: true, service: true }],
    ["Air con service", "air conditioning", { mot: false, service: false }],
    ["Brake pads", "brakes", { mot: false, service: false }],
  ])("%s", (name, category, covered) => {
    expect(workCovered({ type: "general", service: { name, category } })).toEqual(covered);
  });

  it("goes by the type when no service was picked", () => {
    expect(workCovered({ type: "mot", service: null })).toEqual({ mot: true, service: false });
  });
});

it("looks up every car when there are more than fit in one request", async () => {
  const asked: string[][] = [];
  const query = {
    select: () => query,
    gte: () => query,
    in: (column: string, values: string[]) => {
      if (column === "vehicle_id") asked.push(values);
      return query;
    },
    order: async () => ({
      data: asked.at(-1)!.map((vehicle_id) => ({
        vehicle_id,
        scheduled_at: "2026-07-10T09:00:00Z",
        status: "scheduled",
        type: "mot",
        service: null,
      })),
      error: null,
    }),
  };
  const ids = Array.from({ length: 250 }, (_, i) => `car-${i}`);

  const found = await fetchVehicleBookings({ from: () => query } as never, ids, new Date("2026-07-06T09:00:00Z"));

  expect(asked.map((batch) => batch.length)).toEqual([100, 100, 50]);
  expect([...found.keys()]).toEqual(ids);
});
