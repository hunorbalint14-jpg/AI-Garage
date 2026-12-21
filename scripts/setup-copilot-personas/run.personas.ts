// Real-model run of the setup copilot against a local Supabase stack.
//
// For each persona: create a fresh prelive garage (as sign-up does), then let
// a second model play the owner — tapping choices, typing answers, applying
// cards with the prices they know — through the same server code the
// onboarding page and its card buttons call. Hand-off buttons (Stripe,
// accounting, logo, import) and invite Send buttons are not pressed: those
// leave the chat or send email. Writes a transcript and checks per persona to
// persona-report/ and prints a summary with the cost of each run.
//
//   npm run test:personas                      # every persona
//   PERSONAS=sole-trader-vague npm run test:personas
//
// Needs ANTHROPIC_API_KEY, the local stack in .env.local (see docs/local-testing.md)
// and, for the company lookup, COMPANIES_HOUSE_API_KEY.

import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { PERSONAS, type Persona } from "./personas";

type Usage = { model: string; usage: Anthropic.Messages.Usage | Anthropic.Beta.BetaUsage };
const copilotUsage: Usage[] = [];

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {} }));
vi.mock("@/lib/ai-usage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai-usage")>();
  return {
    ...actual,
    recordAiUsage: (args: { model: string; usage: Usage["usage"] }) => {
      copilotUsage.push({ model: args.model, usage: args.usage });
    },
  };
});

const OWNER_MODEL = process.env.PERSONA_OWNER_MODEL ?? "claude-sonnet-5-5";
const MAX_OWNER_TURNS = 45;
const REPORT_DIR = "persona-report";

const selected = (process.env.PERSONAS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const personas = selected.length ? PERSONAS.filter((p) => selected.includes(p.key)) : PERSONAS;

const anthropic = new Anthropic();
const summaries: string[] = [];

async function setupGarage(persona: Persona) {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const admin = createAdminClient();
  const stamp = Date.now().toString(36);
  const slug = `persona-${persona.key}-${stamp}`.slice(0, 40).replace(/-+$/, "");
  const email = `owner+${stamp}@persona.example`;

  await admin.from("feature_flags").upsert({ key: "setup_copilot", enabled: true }, { onConflict: "key" });

  const { data: userRes, error: userErr } = await admin.auth.admin.createUser({
    email,
    password: `Persona-${stamp}-Pw1!`,
    email_confirm: true,
    user_metadata: { full_name: persona.ownerName },
  });
  if (userErr || !userRes.user) throw new Error(`createUser: ${userErr?.message}`);
  const billing =
    persona.plan === "pro"
      ? {
          tenant_plan: "pro",
          tenant_subscription_status: "active",
          tenant_current_period_end: new Date(Date.now() + 20 * 86400_000).toISOString(),
          tenant_trial_end: null,
        }
      : { tenant_plan: "starter", tenant_subscription_status: null, tenant_current_period_end: null, tenant_trial_end: null };
  const { data: org, error: orgErr } = await admin
    .from("organizations")
    .insert({ slug, name: persona.garageName, ...billing })
    .select("id")
    .single();
  if (orgErr || !org) throw new Error(`org: ${orgErr?.message}`);
  const { data: loc, error: locErr } = await admin
    .from("locations")
    .insert({ organization_id: org.id, slug, name: persona.garageName })
    .select("id, slug, name, live_at")
    .single();
  if (locErr || !loc) throw new Error(`location: ${locErr?.message}`);
  await admin.from("organizations").update({ primary_location_id: loc.id }).eq("id", org.id);
  const { error: linkErr } = await admin.from("org_users").insert({ user_id: userRes.user.id, organization_id: org.id, role: "owner" });
  if (linkErr) throw new Error(`org_users: ${linkErr.message}`);

  const location = loc as { id: string; slug: string; name: string; live_at: string | null };
  const ctx = {
    user: { id: userRes.user.id, email, fullName: persona.ownerName },
    sessionId: null,
    organization: { id: org.id as string, slug, name: persona.garageName, primary_location_id: location.id },
    location,
    activeLocation: location,
    accessibleLocations: [location],
    branding: { primaryColor: null, logoUrl: null, dpaVersion: null },
    tenantBilling: billing,
    orgRole: "owner" as const,
    locationRole: null,
    locationPermissions: null,
    motTester: false,
    motQcReviewer: false,
    platformAccess: false,
    supabase: admin as never,
  };
  return { admin, ctx };
}

type OwnerMove = {
  apply?: { id: string; prices?: (number | null)[]; keep?: boolean[] }[];
  dismiss?: string[];
  pick?: string[];
  type?: string;
  note?: string;
};

async function ownerTurn(persona: Persona, history: string, screen: string): Promise<{ move: OwnerMove; usage: Usage }> {
  const system = `You are role-playing a UK garage owner using a new garage-management app's setup chat for the first time. Stay in character; only use facts from your brief. Never invent details your brief doesn't give; if something isn't covered, pick the "Not sure"/"Later" style answer or say you don't know.

YOUR BRIEF:
${persona.brief}

Each step you see the chat so far and what's on screen now. Reply with ONLY a JSON object:
{
  "apply": [{"id": "<card id>", "prices": [<number or null per row, in card order>], "keep": [<true/false per row>]}],   // cards to press Apply on now; prices/keep only for price-list cards
  "dismiss": ["<card id>"],          // cards to dismiss
  "pick": ["<exact choice label>"],  // tap choice(s) of the open question (several only if it says multi)
  "type": "<free text>",             // OR type a message instead of tapping
  "note": "<one line: anything confusing, wrong or annoying you noticed on this screen, else empty>"
}
Rules: apply a waiting card only if it matches your brief (on a price list, fill in the prices from your brief, null for the rest, keep=false for rows you don't offer). Don't press hand-off buttons or invite Send buttons (they're not listed as cards for you). Give either "pick" or "type", not both, unless there is no question open, then use "type". Be a realistic, slightly busy owner.`;
  const res = await anthropic.messages.create({
    model: OWNER_MODEL,
    max_tokens: 800,
    system,
    messages: [{ role: "user", content: `CHAT SO FAR:\n${history || "(nothing yet)"}\n\nON SCREEN NOW:\n${screen}` }],
  });
  const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const json = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  let move: OwnerMove = {};
  try {
    move = JSON.parse(json) as OwnerMove;
  } catch {
    move = { type: text.trim().slice(0, 300), note: "owner reply was not JSON" };
  }
  return { move, usage: { model: OWNER_MODEL, usage: res.usage } };
}

describe.each(personas)("setup copilot persona: $key", (persona) => {
  it(
    "runs setup end to end",
    async () => {
      const { admin, ctx } = await setupGarage(persona);
      const sc = await import("@/lib/setup-copilot");
      const shared = await import("@/lib/setup-copilot-shared");
      const { answerText } = await import("@/lib/setup-copilot-questions");
      const { costPence } = await import("@/lib/ai-usage");
      const sw = await import("@/lib/settings-writes");

      const usageStart = copilotUsage.length;
      const ownerUsage: Usage[] = [];
      const log: string[] = [`# ${persona.key}: ${persona.garageName} (${persona.plan})`, ""];
      const notes: string[] = [];
      const errors: string[] = [];
      const t0 = Date.now();

      const created = await sc.createSession(admin, ctx as never);
      if ("error" in created) throw new Error(created.error);
      let session = created;

      let message = "";
      let turns = 0;
      for (; turns < MAX_OWNER_TURNS; turns++) {
        const turnStart = Date.now();
        const turn = await sc.runCopilotTurn(admin, ctx as never, session, message);
        if ("error" in turn) {
          errors.push(`turn ${turns}: ${turn.error}`);
          log.push(`**ERROR:** ${turn.error}`, "");
          const reloaded = await sc.loadSession(admin, ctx.organization.id, session.id);
          if (!reloaded) break;
          session = reloaded;
          if (errors.length >= 3) break;
          continue; // resend the same message, as the owner would
        }
        session = turn.session;
        const r = turn.reply;
        log.push(`**Copilot** (${((Date.now() - turnStart) / 1000).toFixed(1)}s): ${r.text || "(no text bubble; only the cards and question below)"}`);
        for (const id of r.proposalIds ?? []) {
          const p = session.proposals.find((x) => x.id === id);
          if (p) log.push(`> card [${p.kind}, ${p.tier}, ${p.status}] ${shared.cardAsText(p.card)}`);
        }
        if (r.question) {
          log.push(`> question \`${r.question.id}\` (${r.question.mode}): ${r.question.prompt} — ${r.question.choices.map((c) => c.label).join(" | ")}`);
        }
        log.push("");
        if (session.completed_at) break;

        const pending = session.proposals.filter((p) => p.status === "pending" && p.kind !== "handoff" && p.kind !== "team_invites");
        const screen = [
          pending.length
            ? `Cards waiting for Apply:\n${pending
                .map((p) => {
                  if (p.payload.kind === "services") {
                    return `- id ${p.id}: PRICE LIST, rows in order: ${p.payload.items.map((it, i) => `${i + 1}. ${it.name}${it.price !== null ? ` (£${it.price})` : ""}`).join("; ")}`;
                  }
                  return `- id ${p.id}: ${shared.cardAsText(p.card)}`;
                })
                .join("\n")}`
            : "No cards waiting.",
          r.question
            ? `Open question (${r.question.mode === "multi" ? "multi: tap one or more" : "tap one"}): ${r.question.prompt}\nChoices: ${r.question.choices.map((c) => `"${c.label}"`).join(", ")}${r.question.help ? `\nHelp: ${r.question.help}` : ""}`
            : "No question open; type a reply.",
        ].join("\n\n");
        const history = session.transcript
          .slice(-14)
          .map((t) => `${t.role === "owner" ? "You" : "Copilot"}: ${t.text || (t.question ? `[shows question: ${t.question.prompt}]` : "[no text]")}`)
          .join("\n");

        const { move, usage } = await ownerTurn(persona, history, screen);
        ownerUsage.push(usage);
        if (move.note) notes.push(`turn ${turns}: ${move.note}`);

        // Card buttons first, the way the owner would before answering.
        const pendingNotes = [...session.pending_notes];
        let proposals = [...session.proposals];
        for (const a of move.apply ?? []) {
          const original = proposals.find((p) => p.id === a.id && p.status === "pending");
          if (!original) continue;
          let p = original;
          if (p.payload.kind === "services") {
            const rows = p.payload.items.map((_, i) => ({ price: a.prices?.[i] ?? null, include: a.keep?.[i] ?? true }));
            const edited = shared.applyServiceEdits(p.payload, { rows });
            if ("error" in edited) {
              errors.push(`turn ${turns}: price card edit refused: ${edited.error}`);
              continue;
            }
            p = { ...p, payload: edited.payload, card: shared.describeProposal(edited.payload) };
          }
          const applied = await sc.applyProposal(admin, ctx as never, p, "owner");
          if ("error" in applied) {
            errors.push(`turn ${turns}: apply ${p.kind} failed: ${applied.error}`);
            log.push(`**Owner pressed Apply on ${p.kind}: FAILED** ${applied.error}`);
            continue;
          }
          proposals = proposals.map((x) => (x.id === p.id ? { ...p, status: "applied" as const, before: applied.before } : x));
          pendingNotes.push(`applied ${shared.cardAsText(p.card)}.`);
          log.push(`**Owner pressed Apply** on ${p.kind}: ${shared.cardAsText(p.card)}`);
        }
        for (const id of move.dismiss ?? []) {
          const p = proposals.find((x) => x.id === id && x.status === "pending");
          if (!p) continue;
          proposals = proposals.map((x) => (x.id === id ? { ...x, status: "dismissed" as const } : x));
          pendingNotes.push(`dismissed the card for ${p.card.title} without applying it.`);
          log.push(`**Owner dismissed** ${p.kind}`);
        }
        if (proposals !== session.proposals || pendingNotes.length !== session.pending_notes.length) {
          await sc.saveSession(admin, session, { proposals, pending_notes: pendingNotes });
          session = { ...session, proposals, pending_notes: pendingNotes };
        }

        const labels = new Set(r.question?.choices.map((c) => c.label) ?? []);
        const picked = (move.pick ?? []).filter((l) => labels.has(l));
        message = r.question && picked.length ? answerText(r.question, picked) : (move.type ?? "").trim() || picked.join(", ");
        if (!message) message = "Not sure";
        log.push(`**Owner** ${picked.length ? "tapped" : "typed"}: ${message}`, "");
      }

      // ------------------------------------------------------------------
      // What actually got saved
      // ------------------------------------------------------------------
      const [vat, company, motSub, bays, services, policies, profileRow] = await Promise.all([
        sw.readVatRegistration(admin, ctx.organization.id),
        sw.readCompanyDetails(admin, ctx.organization.id),
        sw.readMotSubcontracted(admin, ctx.location.id),
        sw.countBays(admin, ctx.location.id),
        admin.from("services").select("name, price, vat_treatment").eq("location_id", ctx.location.id),
        sw.readPolicies(admin, ctx.organization.id),
        admin.from("organizations").select("ai_profile, ai_onboarded_at").eq("id", ctx.organization.id).single(),
      ]);
      const hours = await sw.readBusinessHours(admin, ctx.location.id);
      const kinds = (k: string) => session.proposals.filter((p) => p.kind === k);
      const handoffs = kinds("handoff").map((p) => (p.payload.kind === "handoff" ? p.payload.target : "?"));
      const e = persona.expect;
      const checks: [string, boolean, string][] = [];
      const check = (name: string, ok: boolean, got: unknown) => checks.push([name, ok, JSON.stringify(got)]);
      check("finished", !!session.completed_at, session.completed_at);
      if (e.vatRegistered !== undefined) check("vat_registered", vat.vatRegistered === e.vatRegistered, vat.vatRegistered);
      if (e.businessStructure) check("business_structure", vat.businessStructure === e.businessStructure, vat.businessStructure);
      if (e.companyLookup && process.env.COMPANIES_HOUSE_API_KEY) check("company_number from CH", !!company?.companyNumber, company);
      if (e.motSubcontracted !== undefined) check("mot_subcontracted", motSub === e.motSubcontracted, motSub);
      if (e.bays !== undefined) check("bays", bays === e.bays, bays);
      if (e.servicesAtLeast !== undefined) check(`services >= ${e.servicesAtLeast}`, (services.data?.length ?? 0) >= e.servicesAtLeast, services.data);
      if (e.labourRate !== undefined) check("labour_charge_rate", Number(policies.labour_charge_rate) === e.labourRate, policies.labour_charge_rate);
      if (e.deposit) {
        const got = { pct: Number(policies.quote_deposit_pct ?? 0), minTotal: policies.quote_deposit_min_total === null ? null : Number(policies.quote_deposit_min_total) };
        check("deposit", got.pct === e.deposit.pct && got.minTotal === e.deposit.minTotal, got);
      }
      const asked = session.transcript.flatMap((t) => (t.question ? [t.question.id] : []));
      if (e.asked) check(`asked ${e.asked.join(", ")}`, e.asked.every((id) => asked.includes(id)), asked);
      if (e.notAsked) check(`didn't ask ${e.notAsked.join(", ")}`, e.notAsked.every((id) => !asked.includes(id)), asked);
      if (e.profileFields) {
        const profile = (profileRow.data?.ai_profile ?? {}) as Record<string, unknown>;
        check(`profile has ${e.profileFields.join(", ")}`, e.profileFields.every((k) => (profile[k] as { length?: number } | undefined)?.length), profile);
      }
      if (e.branchesCard !== undefined) check("branches card", kinds("branches").length > 0 === e.branchesCard, kinds("branches").map((p) => p.card));
      if (e.invitesCard !== undefined) check("invites card", kinds("team_invites").length > 0 === e.invitesCard, kinds("team_invites").map((p) => p.payload));
      if (e.handoffs) check("hand-offs offered", e.handoffs.every((h) => (handoffs as string[]).includes(h)) && handoffs.every((h) => e.handoffs!.includes(h)), handoffs);
      check("no turn errors", errors.length === 0, errors);

      const copilotCost = copilotUsage.slice(usageStart).reduce((s, u) => s + costPence(u.model, u.usage), 0);
      const ownerCost = ownerUsage.reduce((s, u) => s + costPence("claude-sonnet-5", u.usage), 0);
      const cacheRead = copilotUsage.slice(usageStart).reduce((s, u) => s + (u.usage.cache_read_input_tokens ?? 0), 0);
      const inputAll = copilotUsage
        .slice(usageStart)
        .reduce((s, u) => s + (u.usage.input_tokens ?? 0) + (u.usage.cache_read_input_tokens ?? 0) + (u.usage.cache_creation_input_tokens ?? 0), 0);
      const models = [...new Set(copilotUsage.slice(usageStart).map((u) => u.model))].join(", ");
      const calls = copilotUsage.length - usageStart;
      const secs = Math.round((Date.now() - t0) / 1000);

      log.push(
        "## Saved state",
        "```json",
        JSON.stringify(
          { vat, company, motSub, bays, hours, services: services.data, policies, aiProfile: profileRow.data?.ai_profile, proposals: session.proposals.map((p) => ({ kind: p.kind, tier: p.tier, status: p.status, card: p.card })) },
          null,
          2,
        ),
        "```",
        "",
        "## Checks",
        ...checks.map(([n, ok, got]) => `- ${ok ? "PASS" : "FAIL"} ${n}: ${got}`),
        "",
        "## Owner's notes",
        ...(notes.length ? notes.map((n) => `- ${n}`) : ["- none"]),
        "",
        `Copilot: ${calls} model calls (${models}), £${(copilotCost / 100).toFixed(2)}, ${Math.round((100 * cacheRead) / Math.max(inputAll, 1))}% of input tokens read from cache. Owner simulator: £${(ownerCost / 100).toFixed(2)}. ${turns} owner turns, ${secs}s.`,
      );
      mkdirSync(REPORT_DIR, { recursive: true });
      writeFileSync(`${REPORT_DIR}/${persona.key}.md`, log.join("\n"));

      const failed = checks.filter(([, ok]) => !ok).map(([n]) => n);
      summaries.push(
        `| ${persona.key} | ${failed.length ? `FAIL: ${failed.join(", ")}` : "PASS"} | ${turns} | ${calls} | £${(copilotCost / 100).toFixed(2)} | ${secs}s |`,
      );
      expect(failed, `failed checks for ${persona.key}`).toEqual([]);
    },
    20 * 60_000,
  );
});

afterAll(() => {
  const table = ["| Persona | Result | Owner turns | Copilot calls | Copilot cost | Time |", "|---|---|---|---|---|---|", ...summaries].join("\n");
  console.log(`\n${table}\n`);
  mkdirSync(REPORT_DIR, { recursive: true });
  writeFileSync(`${REPORT_DIR}/summary.md`, table);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Setup copilot personas\n\n${table}\n`);
});
