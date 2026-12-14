import { describe, it, expect } from "vitest";
import { tierFor, parseClock, parseProposalInput, describeProposal, BASE_TIER } from "./setup-copilot-shared";

describe("tierFor", () => {
  it("auto-applies low-risk settings only while prelive", () => {
    expect(tierFor("opening_hours", false)).toBe("auto");
    expect(tierFor("bays", false)).toBe("auto");
    expect(tierFor("opening_hours", true)).toBe("confirm");
  });

  it("always confirms business and VAT details", () => {
    expect(BASE_TIER.business_details).toBe("confirm");
    expect(tierFor("business_details", false)).toBe("confirm");
  });
});

describe("parseClock", () => {
  it.each([
    ["08:00", 480],
    ["8:30", 510],
    ["24:00", 1440],
  ])("%s → %i", (v, out) => expect(parseClock(v)).toBe(out));

  it.each(["8", "25:00", "24:30", "08:60", 800])("rejects %s", (v) => expect(parseClock(v)).toBeNull());
});

describe("parseProposalInput", () => {
  it("parses business details", () => {
    expect(
      parseProposalInput("propose_business_details", {
        business_structure: "limited_company",
        vat_registered: true,
        vat_number: "GB123456789",
      }),
    ).toEqual({
      payload: {
        kind: "business_details",
        value: { vatRegistered: true, vatNumber: "GB123456789", businessStructure: "limited_company" },
      },
    });
  });

  it("refuses business details without a structure or with a bad VAT number", () => {
    expect(parseProposalInput("propose_business_details", { vat_registered: false })).toHaveProperty("error");
    expect(
      parseProposalInput("propose_business_details", { business_structure: "sole_trader", vat_registered: true, vat_number: "nope" }),
    ).toHaveProperty("error");
  });

  it("parses opening hours into weekday minutes", () => {
    expect(
      parseProposalInput("set_opening_hours", {
        days: [
          { day: "monday", open: "08:00", close: "18:00" },
          { day: "Sat", open: "08:30", close: "12:30" },
        ],
      }),
    ).toEqual({ payload: { kind: "opening_hours", weekly: { 1: { open: 480, close: 1080 }, 6: { open: 510, close: 750 } } } });
  });

  it("refuses duplicate days, unknown days and backwards hours", () => {
    const dup = { days: [{ day: "monday", open: "08:00", close: "18:00" }, { day: "mon", open: "09:00", close: "17:00" }] };
    expect(parseProposalInput("set_opening_hours", dup)).toHaveProperty("error");
    expect(parseProposalInput("set_opening_hours", { days: [{ day: "funday", open: "08:00", close: "18:00" }] })).toHaveProperty("error");
    expect(parseProposalInput("set_opening_hours", { days: [{ day: "monday", open: "18:00", close: "08:00" }] })).toHaveProperty("error");
    expect(parseProposalInput("set_opening_hours", { days: [] })).toHaveProperty("error");
  });

  it("names bays, filling gaps with defaults", () => {
    expect(parseProposalInput("add_bays", { count: 3, names: ["Ramp A", ""] })).toEqual({
      payload: { kind: "bays", names: ["Ramp A", "Bay 2", "Bay 3"] },
    });
    expect(parseProposalInput("add_bays", { count: 0 })).toHaveProperty("error");
    expect(parseProposalInput("add_bays", { count: 2.5 })).toHaveProperty("error");
  });

  it("parses the MOT arrangement", () => {
    expect(parseProposalInput("set_mot_arrangement", { mot_subcontracted: true })).toEqual({
      payload: { kind: "mot_arrangement", motSubcontracted: true },
    });
    expect(parseProposalInput("set_mot_arrangement", {})).toHaveProperty("error");
  });

  it("keeps only the AI profile fields that were sent, coerced", () => {
    expect(parseProposalInput("update_ai_profile", { tone: " Warm & reassuring ", services: ["MOT", 4] })).toEqual({
      payload: { kind: "ai_profile", answers: { tone: "Warm & reassuring", services: ["MOT"] } },
    });
    expect(parseProposalInput("update_ai_profile", {})).toHaveProperty("error");
  });

  it("refuses unknown tools", () => {
    expect(parseProposalInput("delete_everything", {})).toHaveProperty("error");
  });
});

describe("describeProposal", () => {
  it("lists every weekday, Monday first, with closed days", () => {
    const card = describeProposal({ kind: "opening_hours", weekly: { 1: { open: 480, close: 1080 } } });
    expect(card.lines[0]).toEqual({ label: "Monday", value: "08:00–18:00" });
    expect(card.lines[6]).toEqual({ label: "Sunday", value: "Closed" });
  });

  it("shows the VAT number only when registered", () => {
    const card = describeProposal({
      kind: "business_details",
      value: { vatRegistered: false, vatNumber: null, businessStructure: "sole_trader" },
    });
    expect(card.lines.map((l) => l.label)).toEqual(["Business type", "VAT registered"]);
  });
});

describe("business details card with lookups", () => {
  const value = { vatRegistered: true, vatNumber: "GB123456789", businessStructure: "limited_company" as const };
  it("shows Companies House details and the HMRC result", () => {
    const card = describeProposal({
      kind: "business_details",
      value,
      company: { companyNumber: "01234567", legalName: "OAKFIELD MOTORS LIMITED", registeredOffice: "1 Station Road, OK1 2AB" },
      vatCheck: { status: "registered", name: "OAKFIELD MOTORS LTD", postcode: "OK1 2AB" },
    });
    const lines = Object.fromEntries(card.lines.map((l) => [l.label, l.value]));
    expect(lines["Registered name"]).toBe("OAKFIELD MOTORS LIMITED");
    expect(lines["Company number"]).toBe("01234567");
    expect(lines["HMRC check"]).toBe("Registered to OAKFIELD MOTORS LTD, OK1 2AB");
  });
  it("warns when HMRC has no record", () => {
    const card = describeProposal({ kind: "business_details", value, vatCheck: { status: "not_found" } });
    expect(card.lines.find((l) => l.label === "HMRC check")?.value).toMatch(/no record/);
  });
});
