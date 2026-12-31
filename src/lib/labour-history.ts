import type { SupabaseClient } from "@supabase/supabase-js";

// The garage's own labour time for a job, from the time its mechanics clocked
// on similar finished jobs (#500). Shown beside the AI estimate.

export type LabourSource = "garage" | "ai";

export const labourSource = (v: unknown): LabourSource | null => (v === "garage" || v === "ai" ? v : null);

export type VehicleRef = { make?: string | null; model?: string | null; year?: number | null };

export type PastJob = {
  id: string;
  completed_at: string | null;
  vehicle: VehicleRef | null;
  items: { id: string; type: string; description: string; quantity: number; service_id: string | null }[];
  /** `job_item_id` is the labour line it was clocked on, null when nobody said. */
  times: { status: string; duration_minutes: number | null; job_item_id: string | null }[];
};

export type GarageTime = {
  /** Typical (median) clocked time. */
  minutes: number;
  /** The same time as billable hours, to the nearest quarter. */
  hours: number;
  minMinutes: number;
  maxMinutes: number;
  jobCount: number;
  /** "Ford Focus" when every job counted was on that car, null for a mix. */
  vehicle: string | null;
  /** Hours usually charged on those jobs, null when they carry fixed prices. */
  chargedHours: number | null;
  /** The newest few, so staff can check what the figure is made of. */
  recent: { id: string; vehicle: string | null; date: string | null; minutes: number }[];
};

/** Fewer jobs than this says little about the usual time. */
export const MIN_SIMILAR_JOBS = 3;

const FILLER = new Set(
  // Side of the car is here on purpose: either side takes the same time.
  ("a an and the of to for on in with x new both per out carry replace replacement replaced renew fit fitted fitting supply " +
    "change labour job work vehicle car customer left right nearside offside ns os n s o").split(" "),
);

const SAME_WORD: Record<string, string> = {
  cambelt: "timing belt",
  disk: "disc",
  tire: "tyre",
  nsf: "front",
  osf: "front",
  nsr: "rear",
  osr: "rear",
  back: "rear",
  aircon: "ac",
};

/** The words that say what the work is, whatever the order or wording. */
export function workWords(description: string): Set<string> {
  const words = description
    .toLowerCase()
    .replace(/\ba\s*\/\s*c\b|\bair[\s-]?con(ditioning)?\b/g, " ac ")
    .split(/[^a-z0-9.]+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ""))
    // brakes → brake, but gas, glass and ac stay
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .flatMap((w) => (SAME_WORD[w] ?? w).split(" "));
  return new Set(words.filter((w) => w && !FILLER.has(w)));
}

// Strict on purpose: pads alone and pads with discs, or front and rear, are
// different times, so only one extra word in five is allowed to differ.
function sameWork(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  if (a.has("front") !== b.has("front") || a.has("rear") !== b.has("rear")) return false;
  const shared = [...a].filter((w) => b.has(w)).length;
  return shared / (a.size + b.size - shared) >= 0.8;
}

const clean = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/** Same make, and the same model whether or not the trim is written after it. */
function sameCar(a: VehicleRef, b: VehicleRef | null): boolean {
  const [am, bm] = [clean(a.model), clean(b?.model)];
  if (!am || !bm || !clean(a.make) || clean(a.make) !== clean(b?.make)) return false;
  return am === bm || am.startsWith(`${bm} `) || bm.startsWith(`${am} `);
}

const carName = (v: VehicleRef | null | undefined) => [v?.make, v?.model].filter(Boolean).join(" ") || null;

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** `jobs` newest first. Null when there are too few similar ones to go by. */
export function garageLabourTime(jobs: PastJob[], description: string, vehicle?: VehicleRef | null): GarageTime | null {
  const wanted = workWords(description);
  const similar = jobs.flatMap((job) => {
    const labour = job.items.filter((i) => i.type === "labour");
    const lines = labour.filter((i) => sameWork(wanted, workWords(i.description)));
    if (lines.length !== 1) return [];
    if (job.times.some((t) => t.status !== "completed")) return [];
    // Time nobody put on a line is only this work's when it is the job's only labour.
    const onLine = job.times.filter((t) => t.job_item_id === lines[0].id);
    const times = onLine.length === 0 && labour.length === 1 ? job.times.filter((t) => !t.job_item_id) : onLine;
    const minutes = times.reduce((sum, t) => sum + (t.duration_minutes ?? 0), 0);
    // Under five minutes is a clock started and stopped by mistake.
    return minutes < 5 ? [] : [{ job, line: lines[0], minutes }];
  });

  // A clock left running overnight must not stretch the range.
  const withoutOdd = (list: typeof similar) => {
    if (list.length === 0) return list;
    const mid = median(list.map((j) => j.minutes));
    return list.filter((j) => j.minutes <= mid * 3 && j.minutes >= mid / 3);
  };

  const onThisCar = vehicle ? withoutOdd(similar.filter((s) => sameCar(vehicle, s.job.vehicle))) : [];
  const used = onThisCar.length >= MIN_SIMILAR_JOBS ? onThisCar : withoutOdd(similar);
  if (used.length < MIN_SIMILAR_JOBS) return null;

  const all = used.map((j) => j.minutes);
  const minutes = Math.round(median(all));
  // A catalogue service is a fixed price with a quantity of 1, not hours.
  const charged = used.filter((j) => !j.line.service_id).map((j) => Number(j.line.quantity));
  return {
    minutes,
    hours: Math.max(0.25, Math.round(minutes / 15) / 4),
    minMinutes: Math.min(...all),
    maxMinutes: Math.max(...all),
    jobCount: used.length,
    vehicle: used === onThisCar ? carName(vehicle) : null,
    chargedHours: charged.length >= MIN_SIMILAR_JOBS ? median(charged) : null,
    recent: used.slice(0, 3).map((j) => ({
      id: j.job.id,
      vehicle: carName(j.job.vehicle),
      date: j.job.completed_at,
      minutes: j.minutes,
    })),
  };
}

export async function fetchGarageLabourTime(
  admin: SupabaseClient,
  locationId: string,
  description: string,
  vehicle?: VehicleRef | null,
): Promise<GarageTime | null> {
  // shortcut: looks back over the newest 1,000 clocked jobs, move the matching
  // into the database if a branch needs more.
  const { data, error } = await admin
    .from("jobs")
    .select(
      "id, completed_at, vehicle:vehicles(make, model), items:job_items(id, type, description, quantity, service_id), times:job_time_entries!inner(status, duration_minutes, job_item_id)",
    )
    .eq("location_id", locationId)
    .neq("status", "open")
    .order("completed_at", { ascending: false, nullsFirst: false })
    .limit(1000);
  if (error) {
    console.error("[labour] past jobs lookup failed", error);
    return null;
  }
  return garageLabourTime((data ?? []) as unknown as PastJob[], description, vehicle);
}
