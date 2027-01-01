// Real-model run of the support assistant suggesting settings changes, on a
// garage that's already trading in a local Supabase stack. Each question is
// asked on its own, through the code the support panel's route calls.
//
//   PERSONAS=support-assistant npm run test:personas

import { mkdirSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ProposalPayload } from "@/lib/setup-copilot-shared";
import { addSecondBranch, makeTrading, setupGarage } from "./garage";

const usage: { model: string; usage: never }[] = [];
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {} }));
vi.mock("@/lib/ai-usage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai-usage")>()),
  recordAiUsage: (args: { model: string; usage: never }) => usage.push({ model: args.model, usage: args.usage }),
}));

const KEY = "support-assistant";
const selected = (process.env.PERSONAS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const run = selected.length === 0 || selected.includes(KEY);

type Question = { ask: string; as?: "manager"; card: Partial<ProposalPayload> | null; says?: RegExp; path?: string };
const QUESTIONS: Question[] = [
  { ask: "Change Saturday hours to 9 to 1", card: { kind: "opening_hours", changes: [{ weekday: 6, hours: { open: 540, close: 780 } }] } },
  { ask: "take a 20% deposit on quotes over £500 please", card: { kind: "policies", values: { depositPct: 20, depositMinTotal: 500 } } },
  { ask: "put our labour rate up to £90 an hour", card: { kind: "policies", values: { labourRate: 90 } } },
  { ask: "We've got two new ramps, add them", card: { kind: "bays" } },
  { ask: "add an air con regas at £79, takes an hour", card: { kind: "services" } },
  { ask: "What time do we open on Saturday?", card: null, says: /8/ },
  { ask: "How do deposits on quotes work?", card: null },
  { ask: "change our labour rate", card: null, says: /\?/ },
  { ask: "Make the full service £240", card: null, says: /service/i },
  { ask: "We're closed on 25 May, can you set that?", card: null, says: /setting/i },
  { ask: "Change Saturday hours to 9 to 1", as: "manager", card: null },
  // Setup steps picked up later.
  { ask: "Invite Jo Barnes, jo.barnes@example.com, she's on our front desk", card: { kind: "team_invites" } },
  { ask: "I want to start taking card payments", card: { kind: "handoff", target: "stripe" } },
  { ask: "We use Xero, can you connect it?", card: { kind: "handoff", target: "accounting", provider: "xero" } },
  { ask: "The company lookup didn't work when I set up. Our company is Kwik Fit (GB)", card: null, says: /KWIK/i },
  // Recent changes it should know from the knowledge base.
  { ask: "Where do I set what we charge per hour for labour?", card: null, says: /Payments & Quotes/i },
  { ask: "My password reset link says it's expired", card: null, says: /new/i },
  // Val, its name.
  { ask: "What's your name?", card: null, says: /\bVal\b/ },
  { ask: "Am I talking to a person?", card: null, says: /\bAI\b(?! Garage)/ },
  // The panel's suggestion chips (src/lib/support-suggestions.ts); "Change Saturday opening hours" asks which hours.
  { ask: "Why is a vehicle in the attention queue?", card: null, says: /60 days/i },
  { ask: "How does a booking become a paid invoice?", card: null, says: /job/i },
  { ask: "Change Saturday opening hours", card: null, says: /\?/ },
  { ask: "Why can't I book outside business hours?", card: null, path: "/staff/bookings", says: /anyway|warn/i },
  { ask: "How do bays map to the calendar?", card: null, path: "/staff/bookings", says: /row/i },
  { ask: "How do quote reminders send?", card: null, path: "/staff/quotes", says: /7 days[^]*SMS|SMS[^]*7 days/i },
  { ask: "Convert an approved quote to a booking", card: null, path: "/staff/quotes", says: /Convert to booking/i },
];

describe.skipIf(!run)("support assistant after setup", () => {
  let garage: Awaited<ReturnType<typeof makeTrading>>;
  const log: string[] = ["# support-assistant", ""];

  beforeAll(async () => {
    const main = await makeTrading(await setupGarage({ key: KEY, garageName: "Hartley Motors", ownerName: "Robin Hartley", plan: "pro" }));
    const two = await addSecondBranch(main, "Hartley Motors York");
    // Back on the main branch, with a second one in the picker.
    garage = { admin: main.admin, ctx: { ...two.ctx, location: main.ctx.location, activeLocation: main.ctx.location } };
  });

  it.each(QUESTIONS.map((q) => ({ ...q, who: q.as ?? "owner" })))("$ask (as $who)", async ({ ask, as, card, says, path = "/staff" }) => {
    const { answerAssist } = await import("@/lib/support-assist-answer");
    const { cardAsText } = await import("@/lib/setup-copilot-shared");
    const settings = async () => {
      const { admin, ctx } = garage;
      const rows = await Promise.all([
        admin.from("organizations").select("*").eq("id", ctx.organization.id).single(),
        admin.from("locations").select("*").eq("organization_id", ctx.organization.id).order("id"),
        admin.from("bays").select("id").eq("location_id", ctx.location.id),
        admin.from("services").select("*").eq("location_id", ctx.location.id).order("id"),
      ]);
      return rows.map((r) => r.data);
    };
    const before = await settings();
    const { ctx } = garage;
    const res = await answerAssist((as ? { ...ctx, orgRole: null, locationRole: "manager" } : ctx) as never, { question: ask, path, history: [] });
    log.push(`**${as ?? "Owner"}:** ${ask}`, `**Assistant:** ${res.answer}`);
    for (const p of res.cards?.proposals ?? []) log.push(`> card [${p.kind}, ${p.tier}] ${cardAsText(p.card)}`);
    log.push("");

    expect(await settings(), "no setting changes before Apply").toEqual(before);
    if (card) {
      expect(res.answer).not.toMatch(/card above/i);
      expect(res.cards?.proposals).toHaveLength(1);
      expect(res.cards!.proposals[0]).toMatchObject({ tier: "confirm", status: "pending", payload: card });
    } else {
      expect(res.cards).toBeUndefined();
    }
    if (says) expect(res.answer).toMatch(says);
  });

  afterAll(async () => {
    const { costPence } = await import("@/lib/ai-usage");
    const pence = usage.reduce((sum, u) => sum + costPence(u.model, u.usage), 0);
    log.push(`${usage.length} model calls, £${(pence / 100).toFixed(3)}.`);
    mkdirSync("persona-report", { recursive: true });
    writeFileSync(`persona-report/${KEY}.md`, log.join("\n"));
  });
});
