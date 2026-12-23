import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  plan: "pro" as string,
  status: "active" as string | null,
  spend: [] as { feature: string; pence: number }[],
  conversations: 0,
  topups: [] as { kind: string; balance: number; used_this_month: number }[],
  draws: [] as { kind: string; amount: number }[],
  error: null as { message: string } | null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: async (row: { kind: string; amount: number }) => {
        state.draws.push({ kind: row.kind, amount: row.amount });
        return { error: null };
      },
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: {
              tenant_plan: state.plan,
              tenant_subscription_status: state.status,
              tenant_current_period_end: null,
              tenant_trial_end: null,
            },
            error: null,
          }),
        }),
      }),
    }),
    rpc: async (name: string) =>
      name === "ai_spend_this_month"
        ? { data: state.spend, error: state.error }
        : { data: name === "ai_topup_balances" ? state.topups : state.conversations, error: null },
  }),
}));

const { AiLimitError, aiResetDate, assertAiAllowance, drawTopup, receptionistPaused, SETUP_MONTHLY_PENCE } = await import(
  "./ai-allowance"
);
const { AI_MODEL_PRICING } = await import("./ai-usage");

const use = (feature = "labour_estimate") => assertAiAllowance({ organizationId: "org1", feature });

beforeEach(() => {
  Object.assign(state, { plan: "pro", status: "active", spend: [], conversations: 0, topups: [], draws: [], error: null });
});

describe("assertAiAllowance", () => {
  it("allows AI below the plan's limit and stops it at the limit", async () => {
    state.spend = [{ feature: "message_draft", pence: 499 }];
    await expect(use()).resolves.toBeUndefined();
    state.spend.push({ feature: "document_summary", pence: 1 });
    await expect(use()).rejects.toThrow(AiLimitError);
  });

  it("gives a lapsed plan the Starter limit", async () => {
    state.spend = [{ feature: "message_draft", pence: 10 }];
    await expect(use()).resolves.toBeUndefined();
    state.status = "canceled";
    await expect(use()).rejects.toThrow(AiLimitError);
  });

  it("keeps setup, everyday AI and the receptionist apart", async () => {
    state.spend = [
      { feature: "setup_copilot", pence: SETUP_MONTHLY_PENCE },
      { feature: "receptionist", pence: 9999 },
    ];
    await expect(use()).resolves.toBeUndefined();
    await expect(use("setup_copilot")).rejects.toThrow(/setup assistant/);

    state.spend = [{ feature: "message_draft", pence: 9999 }];
    await expect(use("setup_copilot")).resolves.toBeUndefined();
  });

  it("only suggests an upgrade when there is a bigger plan", async () => {
    state.spend = [{ feature: "message_draft", pence: 1500 }];
    await expect(use()).rejects.toThrow(/buy more or upgrade/);
    state.plan = "growth";
    await expect(use()).rejects.toThrow(/can buy more in Settings/);
  });

  it("keeps working when usage can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.error = { message: "down" };
    await expect(use()).resolves.toBeUndefined();
    await expect(receptionistPaused("org1")).resolves.toBe(false);
  });
});

it("pauses the receptionist after the plan's conversations", async () => {
  state.plan = "growth";
  state.conversations = 99;
  expect(await receptionistPaused("org1")).toBe(false);
  state.conversations = 100;
  expect(await receptionistPaused("org1")).toBe(true);
});

describe("top-ups", () => {
  const spend = (pence: number) => (state.spend = [{ feature: "message_draft", pence }]);
  const topup = (kind: string, balance: number, used_this_month = 0) =>
    (state.topups = [{ kind, balance, used_this_month }]);

  it("keeps AI on for any plan until the top-up runs out", async () => {
    Object.assign(state, { plan: "starter", status: null });
    spend(10);
    await expect(use()).rejects.toThrow(AiLimitError);
    topup("ai", 200);
    await expect(use()).resolves.toBeUndefined();
    topup("ai", 0, 200);
    spend(210);
    await expect(use()).rejects.toThrow(AiLimitError);
  });

  it("uses the monthly allowance first, then only the part past it", async () => {
    topup("ai", 200);
    spend(499);
    await drawTopup("org1", "ai", 2);
    expect(state.draws).toEqual([]);
    spend(501.5);
    await drawTopup("org1", "ai", 2);
    expect(state.draws).toEqual([{ kind: "ai", amount: -1.5 }]);
  });

  it("never takes more than the use itself or what's left", async () => {
    // Was on Growth, now on Starter: this month's earlier use isn't charged to the top-up.
    Object.assign(state, { plan: "starter", status: null });
    spend(900);
    topup("ai", 200);
    await drawTopup("org1", "ai", 2);
    topup("ai", 0.5);
    await drawTopup("org1", "ai", 2);
    topup("ai", 0);
    await drawTopup("org1", "ai", 2);
    expect(state.draws.map((d) => d.amount)).toEqual([-2, -0.5]);
  });

  it("gives the plan's own allowance back in full after an upgrade", async () => {
    spend(300); // 10p from Starter's allowance, 200p from a top-up, 90p on Pro
    topup("ai", 0, 200);
    await drawTopup("org1", "ai", 90);
    expect(state.draws).toEqual([]);
    spend(699);
    await expect(use()).resolves.toBeUndefined();
  });

  it("covers extra receptionist conversations, apart from the AI top-up", async () => {
    state.plan = "growth";
    state.conversations = 100;
    topup("ai", 200);
    expect(await receptionistPaused("org1")).toBe(true);
    topup("receptionist", 25);
    expect(await receptionistPaused("org1")).toBe(false);
    state.conversations = 101;
    await drawTopup("org1", "receptionist", 1);
    expect(state.draws).toEqual([{ kind: "receptionist", amount: -1 }]);
  });
});

it("resets on the 1st, UK time", () => {
  expect(aiResetDate(new Date("2026-12-23T12:00:00Z"))).toBe("1 January");
  // 23:30 UTC on 30 June is already 1 July in London.
  expect(aiResetDate(new Date("2026-06-30T23:30:00Z"))).toBe("1 August");
});

describe("every Claude call in src", () => {
  const callers = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test."))
    .map((f) => ({ file: f, text: readFileSync(join("src", f), "utf8") }))
    .filter(({ text }) => /new Anthropic\(/.test(text) && /messages\.(create|parse|stream)\(/.test(text));

  it("checks the monthly limit first", () => {
    expect(callers.length).toBeGreaterThan(15);
    // The receptionist has its own limit, checked in receptionist/inbound.ts.
    const unchecked = callers.filter(
      ({ file, text }) => !text.includes("await assertAiAllowance(") && !file.endsWith("receptionist/agent.ts"),
    );
    expect(unchecked.map((c) => c.file)).toEqual([]);
  });

  it("uses a model with a price, so its cost counts in full", () => {
    for (const { file, text } of callers) {
      for (const [model] of text.matchAll(/claude-(?:haiku|sonnet|opus|fable)-[\d-]+/g)) {
        expect(AI_MODEL_PRICING[model], `${model} in ${file}`).toBeDefined();
      }
    }
  });
});
