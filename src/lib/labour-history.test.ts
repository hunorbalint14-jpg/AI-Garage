import { describe, expect, it } from "vitest";
import { garageLabourTime, workWords, type PastJob } from "./labour-history";

let n = 0;
const past = (description: string, minutes: number, over: Partial<PastJob> & { hours?: number; service?: string } = {}): PastJob => ({
  id: `j${++n}`,
  completed_at: "2026-12-01T10:00:00Z",
  vehicle: { make: "FORD", model: "FOCUS ZETEC" },
  items: [{ id: "line", type: "labour", description, quantity: over.hours ?? 1, service_id: over.service ?? null }],
  times: [{ status: "completed", duration_minutes: minutes, job_item_id: null }],
  ...over,
});
const focus = { make: "Ford", model: "Focus" };
const time = (jobs: PastJob[], description = "Front brake pads", vehicle: typeof focus | null = focus) =>
  garageLabourTime(jobs, description, vehicle);

describe("workWords", () => {
  it("reads different wordings of the same work alike", () => {
    expect(workWords("Replace N/S front brake pads")).toEqual(workWords("Front brake pad replacement"));
    expect(workWords("Cambelt kit")).toEqual(workWords("Timing belt kit"));
    expect(workWords("A/C regas")).toEqual(workWords("Air con regas"));
  });
});

describe("garageLabourTime", () => {
  it("gives the median, range and billable hours from three similar jobs", () => {
    const t = time([past("Replace front brake pads", 90), past("Front brake pads", 100), past("Fit front brake pads", 130)]);
    expect(t).toMatchObject({ minutes: 100, hours: 1.75, minMinutes: 90, maxMinutes: 130, jobCount: 3, vehicle: "Ford Focus", chargedHours: 1 });
  });

  it("says nothing with fewer than three", () => {
    expect(time([past("Front brake pads", 90), past("Front brake pads", 100)])).toBeNull();
    expect(time([past("Front brake pads", 90), past("Front brake pads", 90), past("Front brake pads", 90)], "replace")).toBeNull();
  });

  it("keeps different work apart", () => {
    const mixed = [past("Rear brake pads", 90), past("Front brake pads and discs", 90), past("Front and rear brake pads", 90)];
    expect(time([...mixed, past("Front brake pads", 60), past("Front brake pads", 60)])).toBeNull();
  });

  it("leaves out jobs whose time isn't only this work", () => {
    const line = (description: string) => ({ id: description, type: "labour", description, quantity: 1, service_id: null });
    expect(
      time([
        past("Front brake pads", 90),
        past("Front brake pads", 90),
        past("", 200, { items: [line("Front brake pads"), line("Full service")] }),
        past("Front brake pads", 90, { times: [{ status: "completed", duration_minutes: 90, job_item_id: null }, { status: "paused", duration_minutes: null, job_item_id: null }] }),
        past("Front brake pads", 2),
      ]),
    ).toBeNull();
  });

  it("counts the time clocked on the line when a job has several", () => {
    const line = (description: string) => ({ id: description, type: "labour", description, quantity: 1, service_id: null });
    const clocked = (job_item_id: string | null, duration_minutes: number) => ({ status: "completed", job_item_id, duration_minutes });
    const mixed = past("", 0, {
      items: [line("Front brake pads"), line("Full service")],
      times: [clocked("Front brake pads", 40), clocked("Full service", 90), clocked("Front brake pads", 20), clocked(null, 15)],
    });
    // The line it was clocked on has since been taken off the job.
    const lineRemoved = past("Front brake pads", 0, { times: [clocked("line", 60), clocked(null, 90)] });
    expect(time([mixed, lineRemoved, past("Front brake pads", 60)])).toMatchObject({ jobCount: 3, minutes: 60, maxMinutes: 60 });
  });

  it("adds up every mechanic on a job and drops a clock left running", () => {
    const two = past("Front brake pads", 0, { times: [{ status: "completed", duration_minutes: 30, job_item_id: null }, { status: "completed", duration_minutes: 30, job_item_id: null }] });
    expect(time([past("Front brake pads", 900), two, past("Front brake pads", 60), past("Front brake pads", 60)])).toMatchObject({
      jobCount: 3,
      minutes: 60,
      maxMinutes: 60,
    });
  });

  it("prefers the same car, and falls back to every car", () => {
    const golf = (m: number) => past("Front brake pads", m, { vehicle: { make: "VW", model: "Golf" } });
    const focusJobs = [60, 60, 60].map((m) => past("Front brake pads", m));
    expect(time([golf(120), golf(120), golf(120), golf(120), ...focusJobs])).toMatchObject({ minutes: 60, vehicle: "Ford Focus" });
    expect(time([golf(120), golf(120), focusJobs[0]])).toMatchObject({ jobCount: 3, vehicle: null });
    expect(time([golf(120), golf(120), focusJobs[0]], "Front brake pads", null)).toMatchObject({ jobCount: 3 });
  });

  it("doesn't read a fixed-price service's quantity as hours", () => {
    expect(time([1, 2, 3].map(() => past("Front brake pads", 90, { service: "s1" })))).toMatchObject({ chargedHours: null });
  });
});
