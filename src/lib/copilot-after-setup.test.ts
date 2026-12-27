import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTableFake } from "@/test/helpers/table-fake";
import { mockStaffContext, mockStaffContextMember } from "@/test/helpers/staff-context-mock";
import type { StaffContext } from "@/lib/staff-context";

// The copilot after first setup: the support assistant suggesting settings
// changes, and the guided chat for a branch added later. The model is scripted;
// the database is the in-memory fake, so "nothing was written" is checkable.

const create = vi.fn();
const betaCreate = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create };
    beta = { messages: { create: betaCreate } };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {} }));
vi.mock("@/lib/ai-usage", () => ({ recordAiUsage: vi.fn() }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: vi.fn(async (key: string) => key === "setup_copilot") }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const { createAdminClient } = await import("@/lib/supabase/admin");
const { isFeatureEnabled } = await import("@/lib/feature-flags");
const { answerAssist } = await import("./support-assist-answer");
const { applyProposal, currentPolicyLines, runCopilotTurn, runSupportSettingsTool, undoProposal } = await import("./setup-copilot");

const DAY = { open: 480, close: 1080 };
const main = { id: "l_main", slug: "leeds", name: "Leeds", live_at: "2026-01-01T00:00:00Z" };
const york = { id: "l_york", slug: "york", name: "York", live_at: null as string | null };

const service = (location_id: string, name: string, price: number | null, extra = {}) => ({
  id: `${location_id}-${name}`, location_id, name, category: "servicing", description: null, price,
  duration_minutes: 60, vat_included: true, vat_treatment: "standard", active: true, ...extra,
});

function seed() {
  return createTableFake({
    organizations: [{
      id: "o_test", vat_registered: true, vat_number: null, business_structure: "limited_company",
      labour_charge_rate: 70, parts_markup_rules: null, quote_deposit_pct: 10, quote_deposit_min_total: null,
      no_show_fee_pence: 0, quote_validity_days: 30, ai_profile: null,
    }],
    locations: [
      { id: "l_main", organization_id: "o_test", business_hours: { 1: DAY, 2: DAY, 6: DAY }, address: "1 High St", mot_subcontracted: false },
      { id: "l_york", organization_id: "o_test", business_hours: {}, address: null, mot_subcontracted: false },
    ],
    services: [service("l_main", "Full service", 185), service("l_main", "Oil change", 60)],
    bays: [],
    setup_copilot_sessions: [],
  });
}

function ctxAt(location: typeof york | typeof main, overrides: Partial<StaffContext> = {}): StaffContext {
  return mockStaffContext({ location, activeLocation: location, accessibleLocations: [main, york], ...overrides });
}

const text = (t: string) => ({ stop_reason: "end_turn", usage: {}, model: "m", content: [{ type: "text", text: t }] });
const calls = (...tools: [string, unknown][]) => ({
  stop_reason: "tool_use", usage: {}, model: "m",
  content: tools.map(([name, input], i) => ({ type: "tool_use", id: `t${i}`, name, input })),
});

let db: ReturnType<typeof seed>;
beforeEach(() => {
  create.mockReset();
  betaCreate.mockReset();
  db = seed();
  vi.mocked(createAdminClient).mockReturnValue(db.admin as never);
  vi.mocked(isFeatureEnabled).mockImplementation(async (key: string) => key === "setup_copilot");
});

const saturday = { days: [{ day: "saturday", open: "09:00", close: "13:00" }] };
const ask = (question: string) => ({ question, path: null, history: [] });

describe("support assistant changing settings", () => {
  it("puts the change on a stored card and writes no setting", async () => {
    create.mockResolvedValueOnce(calls(["change_opening_hours", saturday])).mockResolvedValueOnce(text("Ready to check.\nSOURCES: none"));

    const res = await answerAssist(ctxAt(main), ask("change Saturday to 9 to 1"));

    expect(res.answer).toBe("Ready to check.");
    const card = res.cards!.proposals[0];
    expect(card).toMatchObject({ kind: "opening_hours", tier: "confirm", status: "pending" });
    expect(card.card.title).toContain("Leeds");
    expect(card.card.lines).toEqual([expect.objectContaining({ was: expect.any(String) })]);
    expect(db.writes.map((w) => w.table)).toEqual(["setup_copilot_sessions"]);
    expect(db.tables.setup_copilot_sessions[0]).toMatchObject({
      id: res.cards!.sessionId, purpose: "support", location_id: "l_main", completed_at: expect.any(String),
    });
  });

  it("makes the card when the model only said there was one", async () => {
    create
      .mockResolvedValueOnce(text("Here's the card to change it to £90. Check it and press Apply.\nSOURCES: none"))
      .mockResolvedValueOnce(calls(["propose_policies", { labour_rate: 90 }]))
      .mockResolvedValueOnce(text("Ready for you to check and apply.\nSOURCES: none"));
    const res = await answerAssist(ctxAt(main), ask("put our labour rate up to £90 an hour"));
    expect(res.cards!.proposals[0].payload).toMatchObject({ values: { labourRate: 90 } });
    expect(create).toHaveBeenCalledTimes(3);
  });

  it("doesn't nudge an answer about card payments", async () => {
    create.mockResolvedValueOnce(text("Card payments go through Stripe. A card payment shows on the invoice.\nSOURCES: none"));
    await answerAssist(ctxAt(main), ask("how do card payments work?"));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("keeps only the corrected card when the model fixes one", async () => {
    create
      .mockResolvedValueOnce(calls(["propose_policies", { deposit_pct: 15 }]))
      .mockResolvedValueOnce(calls(["propose_policies", { deposit_pct: 20 }]))
      .mockResolvedValueOnce(text("Ready.\nSOURCES: none"));
    const res = await answerAssist(ctxAt(main), ask("set a 20% deposit"));
    expect(res.cards!.proposals).toHaveLength(1);
    expect(res.cards!.proposals[0].payload).toMatchObject({ values: { depositPct: 20 } });
  });

  it.each([
    ["a manager", () => ({ ...mockStaffContextMember({}), location: main, activeLocation: main }), true],
    ["an admin", () => ctxAt(main, { orgRole: "admin" }), true],
    ["the platform team", () => ctxAt(main, { platformAccess: true }), true],
    ["the owner with the flag off", () => ctxAt(main), false],
  ])("gives %s the read-only assistant, even if the model asks for a change", async (_who, ctx, flagOn) => {
    if (!flagOn) vi.mocked(isFeatureEnabled).mockResolvedValue(false);
    create.mockResolvedValueOnce(calls(["change_opening_hours", saturday])).mockResolvedValueOnce(text("Ask the owner.\nSOURCES: none"));

    const res = await answerAssist(ctx() as StaffContext, ask("change Saturday"));

    expect(res.cards).toBeUndefined();
    const request = create.mock.calls[0][0];
    expect(request.tools.map((t: { name: string }) => t.name)).not.toContain("change_opening_hours");
    expect(request.system[0].text).not.toContain("CHANGING SETTINGS");
    expect(db.writes).toEqual([]);
  });

  it("makes no card for a value that's already set", async () => {
    const out = await runSupportSettingsTool(db.admin as never, ctxAt(main), "propose_policies", { deposit_pct: 10 });
    expect(out.isError).toBe(true);
    expect(out.text).toMatch(/Nothing to change/);
    expect(out.proposal).toBeUndefined();
  });

  it("drafts team invites only for addresses the owner typed", async () => {
    const invites = { invites: [{ name: "Jo", email: "jo@example.com", role: "mechanic" }] };
    const guessed = await runSupportSettingsTool(db.admin as never, ctxAt(main), "draft_team_invites", invites, "add Jo as a mechanic");
    expect(guessed).toMatchObject({ isError: true });
    const typed = await runSupportSettingsTool(db.admin as never, ctxAt(main), "draft_team_invites", invites, "add Jo, jo@example.com, mechanic");
    expect(typed.proposal).toMatchObject({ kind: "team_invites", status: "pending" });
    expect(db.writes).toEqual([]);
  });

  it("offers a Stripe button without promising a way back to the chat", async () => {
    const out = await runSupportSettingsTool(db.admin as never, ctxAt(main), "offer_handoff", { target: "stripe" });
    expect(out.proposal).toMatchObject({ kind: "handoff", status: "pending" });
    expect(out.proposal!.card.lines.map((l) => l.value).join(" ")).not.toMatch(/come back/i);
  });

  it("waits for Apply even when no branch is live yet", async () => {
    const leeds = { ...main, live_at: null };
    const out = await runSupportSettingsTool(db.admin as never, ctxAt(leeds as never, { accessibleLocations: [leeds] }), "add_bays", { count: 1 });
    expect(out.proposal).toMatchObject({ tier: "confirm", status: "pending" });
    expect(db.writes).toEqual([]);
  });

  it("numbers new bays on from the ones the branch has", async () => {
    db.tables.bays.push({ id: "b1", location_id: "l_main", name: "Bay 1" }, { id: "b2", location_id: "l_main", name: "MOT bay" }, { id: "b3", location_id: "l_york", name: "Bay 2" });
    const plain = await runSupportSettingsTool(db.admin as never, ctxAt(main), "add_bays", { count: 2 });
    expect(plain.proposal?.payload).toMatchObject({ names: ["Bay 2", "Bay 3"] });
    const named = await runSupportSettingsTool(db.admin as never, ctxAt(main), "add_bays", { count: 2, names: ["Tyre bay"] });
    expect(named.proposal?.payload).toMatchObject({ names: ["Tyre bay", "Bay 2"] });
  });

  it("applies over the hours saved at that moment, and undoes back to them", async () => {
    const ctx = ctxAt(main);
    const { proposal } = await runSupportSettingsTool(db.admin as never, ctx, "change_opening_hours", saturday);
    // Someone changes Tuesday in Settings while the card is open.
    const row = db.tables.locations[0];
    row.business_hours = { 1: DAY, 2: { open: 600, close: 900 }, 6: DAY };

    const applied = await applyProposal(db.admin as never, ctx, proposal!, "owner");
    if ("error" in applied) throw new Error(applied.error);
    expect(row.business_hours).toEqual({ 1: DAY, 2: { open: 600, close: 900 }, 6: { open: 540, close: 780 } });

    await undoProposal(db.admin as never, ctx, { ...proposal!, status: "applied", before: applied.before });
    expect(row.business_hours).toEqual({ 1: DAY, 2: { open: 600, close: 900 }, 6: DAY });
  });
});

describe("currentPolicyLines", () => {
  const unset = { labour_charge_rate: null, parts_markup_rules: null, quote_deposit_pct: null, quote_deposit_min_total: null, no_show_fee_pence: null, quote_validity_days: null };

  it("says what applies when nothing is set", () => {
    const lines = currentPolicyLines(unset);
    expect(lines).toContainEqual({ label: "Labour rate", value: "Not set" });
    expect(lines.find((l) => l.label === "Parts markup")?.value).toContain("75%");
  });
});

describe("guided setup for a later branch", () => {
  const session = () => ({
    id: "s1", organization_id: "o_test", location_id: "l_york", purpose: "branch" as const, user_id: "u_test",
    messages: [], transcript: [], proposals: [], pending_notes: [], completed_at: null,
  });

  async function turn(tool: [string, unknown], ctx = ctxAt(york)) {
    betaCreate.mockResolvedValueOnce(calls(tool)).mockResolvedValueOnce(text("Next."));
    const res = await runCopilotTurn(db.admin as never, ctx, session() as never, "");
    if ("error" in res) throw new Error(res.error);
    return res.session;
  }

  it("waits for Apply on everything while another branch is trading", async () => {
    const out = await turn(["add_bays", { count: 2 }]);
    expect(out.proposals[0]).toMatchObject({ kind: "bays", tier: "confirm", status: "pending" });
    expect(db.tables.bays).toEqual([]);
  });

  it("saves bays straight away when no branch is live", async () => {
    const out = await turn(["add_bays", { count: 1 }], ctxAt(york, { accessibleLocations: [{ ...main, live_at: null }, york] }));
    expect(out.proposals[0]).toMatchObject({ kind: "bays", status: "applied" });
    expect(db.tables.bays).toEqual([expect.objectContaining({ location_id: "l_york" })]);
  });

  it("copies another branch's prices onto a card, minus what this one has", async () => {
    db.tables.services.push(service("l_york", "oil change", 55));
    const out = await turn(["copy_price_list", { branch_name: "leeds" }]);
    expect(out.proposals[0]).toMatchObject({
      kind: "services", tier: "confirm", status: "pending",
      payload: { items: [{ name: "Full service", price: 185 }] },
    });
    expect(db.tables.services).toHaveLength(3);

    await applyProposal(db.admin as never, ctxAt(york), out.proposals[0], "owner");
    expect(db.tables.services.at(-1)).toMatchObject({ location_id: "l_york", name: "Full service", price: 185, vat_included: true });
  });

  it("keeps each copied price's own VAT setting when the source mixes them", async () => {
    db.tables.services[1].vat_included = false;
    const out = await turn(["copy_price_list", { branch_name: "Leeds" }]);
    await applyProposal(db.admin as never, ctxAt(york), out.proposals[0], "owner");
    const copied = db.tables.services.filter((s) => s.location_id === "l_york");
    expect(Object.fromEntries(copied.map((s) => [s.name, s.vat_included]))).toEqual({ "Full service": true, "Oil change": false });
  });

  it("won't copy from a branch the owner doesn't have", async () => {
    const out = await turn(["copy_price_list", { branch_name: "Someone else's" }]);
    expect(out.proposals).toEqual([]);
  });
});
