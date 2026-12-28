import { describe, expect, it } from "vitest";
import { workCovered } from "./booked-work";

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
