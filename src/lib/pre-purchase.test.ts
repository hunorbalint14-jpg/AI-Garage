import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/dvla", () => ({ lookupMotHistory: vi.fn() }));
vi.mock("@/lib/dvsa-recalls", () => ({ checkVehicleRecalls: vi.fn() }));

const { lookupMotHistory } = await import("@/lib/dvla");
const { checkVehicleRecalls } = await import("@/lib/dvsa-recalls");
const { loadVehicleFacts } = await import("./pre-purchase-server");
const { hasBuyerAgreed, mileageDrops, motWarning, unfinishedReason } = await import("./pre-purchase");

beforeEach(() => vi.clearAllMocks());

describe("mileageDrops", () => {
  it("finds a reading lower than the one before, whatever order they come in", () => {
    const drops = mileageDrops([
      { date: "2026-12-27", miles: 41_000 },
      { date: "2024-01-05", miles: 30_000 },
      { date: "2025-06-01", miles: null },
      { date: "2025-01-05", miles: 62_000 },
    ]);
    expect(drops).toEqual([{ from: { date: "2025-01-05", miles: 62_000 }, to: { date: "2026-12-27", miles: 41_000 } }]);
  });

  it("accepts mileage that rises or stays the same", () => {
    expect(mileageDrops([{ date: "2024-01-05", miles: 10 }, { date: "2025-01-05", miles: 10 }, { date: "2026-01-05", miles: 11 }])).toEqual([]);
  });
});

describe("unfinishedReason", () => {
  it("wants a mark or a reason for every item", () => {
    expect(unfinishedReason([{ rag: "not_checked", not_checked_reason: "  " }, { rag: "green", not_checked_reason: null }])).toMatch(/^1 item still needs a mark/);
    expect(unfinishedReason([{ rag: "not_checked", not_checked_reason: "Not fitted" }, { rag: "red", not_checked_reason: null }])).toBeNull();
  });
});

describe("loadVehicleFacts", () => {
  it("keeps tests newest first, in miles, with the latest pass's expiry", async () => {
    const test = { odometerUnit: "MI", defects: [] };
    vi.mocked(lookupMotHistory).mockResolvedValue({
      success: true, registration: "AB19CDE", make: null, model: null,
      tests: [
        { ...test, completedDate: "2024.01.05 10:00:00", testResult: "PASSED", expiryDate: "2025.01.04", odometerValue: "100", odometerUnit: "KM" },
        { ...test, completedDate: "2026-01-08T09:14:00.000Z", testResult: "FAILED", expiryDate: null, odometerValue: "48210" },
        { ...test, completedDate: "2025-01-08T09:14:00.000Z", testResult: "PASSED", expiryDate: "2026-01-07", odometerValue: "40000" },
      ],
    });
    vi.mocked(checkVehicleRecalls).mockResolvedValue({ success: true, hasRecall: false, known: true, recalls: [] });
    const facts = await loadVehicleFacts("AB19CDE");
    expect(facts.mot?.expiry).toBe("2026-01-07");
    expect(facts.mot?.tests.map((t) => [t.date, t.miles])).toEqual([["2026-01-08", 48210], ["2025-01-08", 40000], ["2024-01-05", 62]]);
    expect(facts.outstandingRecall).toBe(false);
  });

  it("never turns 'DVSA couldn't say' into 'nothing found'", async () => {
    vi.mocked(lookupMotHistory).mockResolvedValue({ success: false, error: "Vehicle not found." });
    vi.mocked(checkVehicleRecalls).mockResolvedValue({ success: true, hasRecall: false, known: false, recalls: [] });
    expect(await loadVehicleFacts("AB19CDE")).toEqual({ mot: null, outstandingRecall: null });
  });
});

describe("booking an inspection online", () => {
  it("warns only when the MOT ends before the appointment", () => {
    expect(motWarning("2027-01-04", "2027-01-05")).toContain("4 January 2027");
    expect(motWarning("2027-01-05", "2027-01-05")).toBeNull();
    expect(motWarning(null, "2027-01-05")).toBeNull();
  });

  it("needs both ticks", () => {
    const form = new FormData();
    form.set("sellerAgreed", "on");
    expect(hasBuyerAgreed(form)).toBe(false);
    form.set("goAhead", "on");
    expect(hasBuyerAgreed(form)).toBe(true);
  });
});
