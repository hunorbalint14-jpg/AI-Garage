import { describe, it, expect } from "vitest";
import { tierFor, parseClock, parseProposalInput, describeProposal, BASE_TIER, parsePrice, applyServiceEdits, policyColumnsFor, mergeHours, withCurrentValues, contextForBranch, cardAsText } from "./setup-copilot-shared";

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

describe("price list (propose_services)", () => {
  const parse = (input: unknown) => parseProposalInput("propose_services", input);

  it("always waits for the owner's Apply", () => {
    expect(BASE_TIER.services).toBe("confirm");
    expect(tierFor("services", false)).toBe("confirm");
  });

  it("fills name, category, time and VAT treatment from the starter template", () => {
    const out = parse({ prices_include_vat: true, services: [{ template_id: "mot" }, { template_id: "full_service", price: 189.999 }] });
    if (!("payload" in out) || out.payload.kind !== "services") throw new Error("expected services");
    expect(out.payload.pricesIncludeVat).toBe(true);
    expect(out.payload.items[0]).toMatchObject({ name: "MOT test (class 4)", category: "mot", price: null, durationMinutes: 60, vatTreatment: "outside_scope" });
    expect(out.payload.items[0].hint).toBeTruthy();
    expect(out.payload.items[1]).toMatchObject({ name: "Full service", category: "servicing", price: 190, durationMinutes: 180, vatTreatment: "standard" });
  });

  it("takes custom entries, defaulting what's missing, and drops duplicate names", () => {
    const out = parse({
      prices_include_vat: null,
      services: [
        { template_id: "custom", name: "DPF clean", category: "diagnostics", price: 120, duration_minutes: 120 },
        { template_id: "custom", name: "Headlight restore", category: "made-up" },
        { template_id: "custom", name: "dpf clean" },
      ],
    });
    if (!("payload" in out) || out.payload.kind !== "services") throw new Error("expected services");
    expect(out.payload.pricesIncludeVat).toBeNull();
    expect(out.payload.items).toHaveLength(2);
    expect(out.payload.items[1]).toMatchObject({ name: "Headlight restore", category: "general", durationMinutes: 60, price: null });
  });

  it.each([
    [{ prices_include_vat: true, services: [] }, /at least one/],
    [{ prices_include_vat: "yes", services: [{ template_id: "mot" }] }, /prices_include_vat/],
    [{ prices_include_vat: true, services: [{ template_id: "nope" }] }, /unknown template_id/],
    [{ prices_include_vat: true, services: [{ template_id: "custom" }] }, /needs a name/],
    [{ prices_include_vat: true, services: [{ template_id: "mot", price: -5 }] }, /between/],
    [{ prices_include_vat: true, services: [{ template_id: "mot", duration_minutes: 2 }] }, /duration_minutes/],
    [{ prices_include_vat: true, services: Array.from({ length: 21 }, (_, i) => ({ template_id: "custom", name: `S${i}` })) }, /Up to 20/],
  ])("rejects %j", (input, msg) => {
    const out = parse(input);
    expect("error" in out && out.error).toMatch(msg);
  });

  it("describes the card with prices, times and the VAT basis", () => {
    const out = parse({ prices_include_vat: false, services: [{ template_id: "interim_service", price: 99 }, { template_id: "diagnostic_check" }] });
    if (!("payload" in out)) throw new Error(out.error);
    const card = describeProposal(out.payload);
    expect(card.title).toBe("Add 2 services to your price list");
    expect(card.lines).toEqual([
      { label: "Interim service", value: "£99.00 · 1 h 30 min" },
      { label: "Diagnostic check", value: "Price to add · 1 h" },
      { label: "VAT on prices", value: "VAT added on top" },
    ]);
  });
});

describe("parsePrice", () => {
  it.each([
    ["£180", 180],
    [" 54.85 ", 54.85],
    ["1,250", 1250],
    ["", null],
    [null, null],
    [45, 45],
  ])("%j → %j", (v, want) => {
    expect(parsePrice(v)).toEqual({ price: want });
  });

  it.each(["abc", "12.345", "-3", 200000])("rejects %j", (v) => {
    expect("error" in parsePrice(v)).toBe(true);
  });
});

describe("applyServiceEdits", () => {
  const out = parseProposalInput("propose_services", {
    prices_include_vat: true,
    services: [{ template_id: "mot" }, { template_id: "full_service" }, { template_id: "aircon_regas" }],
  });
  if (!("payload" in out) || out.payload.kind !== "services") throw new Error("expected services");
  const payload = out.payload;

  it("saves the owner's typed prices and drops unticked rows", () => {
    const res = applyServiceEdits(payload, {
      rows: [
        { price: "45", include: true },
        { price: "£199.50", include: true },
        { price: "", include: false },
      ],
    });
    if ("error" in res) throw new Error(res.error);
    expect(res.payload.items.map((i) => [i.name, i.price])).toEqual([
      ["MOT test (class 4)", 45],
      ["Full service", 199.5],
    ]);
    expect(res.payload.pricesIncludeVat).toBe(true);
  });

  it("keeps a blank price as quoted per job", () => {
    const res = applyServiceEdits(payload, { rows: payload.items.map(() => ({ price: "", include: true })) });
    if ("error" in res) throw new Error(res.error);
    expect(res.payload.items.every((i) => i.price === null)).toBe(true);
  });

  it("refuses a bad price, a mismatched list or nothing kept", () => {
    expect(applyServiceEdits(payload, { rows: [{ price: "lots", include: true }, { price: "" }, { price: "" }] })).toMatchObject({ error: /MOT test.*isn't a price/ });
    expect(applyServiceEdits(payload, { rows: [{ price: "1" }] })).toMatchObject({ error: /changed/ });
    expect(applyServiceEdits(payload, null)).toMatchObject({ error: /changed/ });
    expect(applyServiceEdits(payload, { rows: payload.items.map(() => ({ price: "", include: false })) })).toMatchObject({ error: /at least one/ });
  });
});

describe("pricing policies", () => {
  it("always waits for Apply, even while prelive", () => {
    expect(tierFor("policies", false)).toBe("confirm");
  });

  it("keeps only the answers the model sent, normalised", () => {
    expect(
      parseProposalInput("propose_policies", { labour_rate: "£65", parts_markup_pct: 50, deposit_pct: 0, no_show_fee: 25, quote_validity_days: 30 }),
    ).toEqual({
      payload: { kind: "policies", values: { labourRate: 65, partsMarkupPct: 50, depositPct: 0, noShowFeePence: 2500, quoteValidityDays: 30 } },
    });
    expect(parseProposalInput("propose_policies", { quote_validity_days: 14 })).toEqual({
      payload: { kind: "policies", values: { quoteValidityDays: 14 } },
    });
  });

  it("rejects an empty call and out-of-range values", () => {
    expect(parseProposalInput("propose_policies", {})).toHaveProperty("error");
    expect(parseProposalInput("propose_policies", { no_show_fee: 150 })).toHaveProperty("error");
    expect(parseProposalInput("propose_policies", { deposit_pct: 120 })).toHaveProperty("error");
    expect(parseProposalInput("propose_policies", { quote_validity_days: 0 })).toHaveProperty("error");
    expect(parseProposalInput("propose_policies", { parts_markup_pct: 33.5 })).toHaveProperty("error");
  });

  it("limits a deposit to bigger quotes, and says so on the card", () => {
    const parsed = parseProposalInput("propose_policies", { deposit_pct: 20, deposit_min_quote: "£500" });
    expect(parsed).toEqual({ payload: { kind: "policies", values: { depositPct: 20, depositMinTotal: 500 } } });
    if ("error" in parsed) throw new Error(parsed.error);
    expect(describeProposal(parsed.payload).lines).toEqual([
      { label: "Deposit on quotes", value: "20% when a customer accepts a quote of £500.00 or more (inc VAT) online" },
    ]);
    // No deposit has no minimum, and a minimum alone means nothing.
    expect(parseProposalInput("propose_policies", { deposit_pct: 0, deposit_min_quote: 500 })).toEqual({
      payload: { kind: "policies", values: { depositPct: 0 } },
    });
    expect(parseProposalInput("propose_policies", { deposit_min_quote: 500 })).toHaveProperty("error");
    expect(parseProposalInput("propose_policies", { deposit_pct: 20, deposit_min_quote: -1 })).toHaveProperty("error");
  });

  it("describes each policy on the card", () => {
    const card = describeProposal({
      kind: "policies",
      values: { labourRate: 65, partsMarkupPct: 50, depositPct: 0, noShowFeePence: 2500, quoteValidityDays: 30 },
    });
    expect(card.title).toBe("Pricing and quote policies");
    expect(card.lines).toEqual([
      { label: "Labour rate", value: "£65.00 an hour, before VAT" },
      { label: "Parts markup", value: "Cost + 50% (cost × 1.5)" },
      { label: "Deposit on quotes", value: "None" },
      { label: "No-show fee", value: "£25.00, card saved when booking online" },
      { label: "Quotes valid for", value: "30 days" },
    ]);
  });
});

describe("policyColumnsFor", () => {
  it("writes only the answered policies, markup as one catch-all band", () => {
    expect(policyColumnsFor({ partsMarkupPct: 50, noShowFeePence: 2000 })).toEqual({
      parts_markup_rules: [{ upToCost: null, multiplier: 1.5 }],
      no_show_fee_pence: 2000,
    });
    expect(policyColumnsFor({ labourRate: 65, depositPct: 0, quoteValidityDays: 14 })).toEqual({
      labour_charge_rate: 65,
      quote_deposit_pct: 0,
      quote_deposit_min_total: null,
      quote_validity_days: 14,
    });
    expect(policyColumnsFor({ depositPct: 20, depositMinTotal: 500 })).toEqual({ quote_deposit_pct: 20, quote_deposit_min_total: 500 });
  });
});

describe("changing some opening hours", () => {
  const nineToFive = { open: 540, close: 1020 };

  it("keeps the days that aren't mentioned", () => {
    const parsed = parseProposalInput("change_opening_hours", { days: [{ day: "saturday", open: "09:00", close: "13:00" }, { day: "monday", closed: true }] });
    if ("error" in parsed || parsed.payload.kind !== "opening_hours") throw new Error("should parse");
    const merged = mergeHours({ 1: nineToFive, 2: nineToFive }, parsed.payload.changes!);
    expect(merged).toEqual({ weekly: { 2: nineToFive, 6: { open: 540, close: 780 } } });
    expect(describeProposal(parsed.payload).lines.map((l) => l.label)).toHaveLength(2);
  });

  it("refuses times it can't use", () => {
    for (const days of [
      [],
      [{ day: "someday", closed: true }],
      [{ day: "friday" }],
      [{ day: "friday", open: "17:00", close: "09:00" }],
      [{ day: "friday", closed: true }, { day: "friday", open: "09:00", close: "17:00" }],
    ]) {
      expect(parseProposalInput("change_opening_hours", { days })).toHaveProperty("error");
    }
  });

  it("won't leave the branch with no open days", () => {
    expect(mergeHours({ 1: nineToFive }, [{ weekday: 1, hours: null }])).toHaveProperty("error");
  });

  it("starts from the default hours when none are saved, as bookings do", () => {
    const merged = mergeHours({}, [{ weekday: 6, hours: { open: 540, close: 780 } }]);
    if ("error" in merged) throw new Error(merged.error);
    expect(Object.keys(merged.weekly).length).toBeGreaterThan(1);
  });
});

describe("branch address", () => {
  it("needs a real address and always waits for Apply", () => {
    expect(parseProposalInput("set_branch_address", { address: "x" })).toHaveProperty("error");
    expect(parseProposalInput("set_branch_address", { address: " 1 High St, Leeds " })).toMatchObject({ payload: { kind: "branch_address", address: "1 High St, Leeds" } });
    expect(tierFor("branch_address", false)).toBe("confirm");
  });
});

describe("withCurrentValues", () => {
  it("shows the old value only where it changes", () => {
    const card = withCurrentValues(
      { title: "Policies", lines: [{ label: "Deposit", value: "20%" }, { label: "Labour rate", value: "£70" }, { label: "New", value: "1" }] },
      [{ label: "Deposit", value: "10%" }, { label: "Labour rate", value: "£70" }],
    );
    expect(card.lines).toEqual([{ label: "Deposit", value: "20%", was: "10%" }, { label: "Labour rate", value: "£70" }, { label: "New", value: "1" }]);
    expect(cardAsText(card)).toContain("Deposit 20% (was 10%)");
  });
});

describe("contextForBranch", () => {
  const a = { id: "a" };
  const b = { id: "b" };
  const ctx = { location: a, activeLocation: a, accessibleLocations: [a, b] };

  it("points at the card's branch, or nowhere if the owner can't act there", () => {
    expect(contextForBranch(ctx, "a")).toBe(ctx);
    expect(contextForBranch(ctx, "b")).toMatchObject({ location: b, activeLocation: b });
    expect(contextForBranch(ctx, "gone")).toBeNull();
  });
});
