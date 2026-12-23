import { createAdminClient } from "@/lib/supabase/admin";
import { tenantBillingActive, tierFor, TIERS, type OrgBilling, type TierConfig } from "@/lib/tenant-plans";
import type { AiUsageContext } from "@/lib/ai-usage";
import type { TopupKind } from "@/lib/ai-topups";

// Each garage's monthly AI limit. Every Claude call goes through
// assertAiAllowance first (ai-allowance.test.ts fails on one that doesn't).
// Three separate limits, so one can't use up another:
//   everyday     — drafts, estimates, summaries, help answers: by plan
//   setup        — the setup copilot: the same for every plan, so a new free
//                  garage can finish setting up
//   receptionist — conversations started, because its texts cost more than its AI
// Past the everyday or receptionist limit, use comes out of the garage's prepaid
// top-up (ai-topups.ts) until that runs out.
// Usage is recorded after each call, so calls already running can go slightly over.

const SETUP_FEATURES = ["setup_copilot", "ai_profile_brief"];
export const SETUP_MONTHLY_PENCE = 300;

/** Its message is safe to show to staff. */
export class AiLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiLimitError";
  }
}

export type AiUsageThisMonth = {
  tier: TierConfig;
  /** Everyday use and conversations exclude what a top-up paid for. */
  everydayPence: number;
  setupPence: number;
  receptionistConversations: number;
  /** What's left of prepaid top-ups: pence of AI, and conversations. */
  topup: Record<TopupKind, number>;
};

// A lapsed plan gets the Starter limit, like its other paid features.
function allowanceTier(org: OrgBilling): TierConfig {
  return tenantBillingActive(org) ? tierFor(org) : TIERS.starter;
}

export async function aiUsageThisMonth(organizationId: string): Promise<AiUsageThisMonth> {
  const admin = createAdminClient();
  const [org, spend, conversations, topups] = await Promise.all([
    admin
      .from("organizations")
      .select("tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end")
      .eq("id", organizationId)
      .single(),
    admin.rpc("ai_spend_this_month", { p_organization_id: organizationId }),
    admin.rpc("receptionist_conversations_this_month", { p_organization_id: organizationId }),
    admin.rpc("ai_topup_balances", { p_organization_id: organizationId }),
  ]);
  const error = org.error ?? spend.error ?? conversations.error ?? topups.error;
  if (error) throw new Error(error.message);

  let everydayPence = 0;
  let setupPence = 0;
  for (const row of spend.data as { feature: string; pence: number }[]) {
    if (SETUP_FEATURES.includes(row.feature)) setupPence += Number(row.pence);
    else if (isEverydayAi(row.feature)) everydayPence += Number(row.pence);
  }
  const topup = (kind: TopupKind) => {
    const row = (topups.data as { kind: string; balance: number; used_this_month: number }[]).find(
      (t) => t.kind === kind,
    );
    return { left: Math.max(0, Number(row?.balance ?? 0)), usedThisMonth: Number(row?.used_this_month ?? 0) };
  };
  const ai = topup("ai");
  const receptionist = topup("receptionist");
  return {
    tier: allowanceTier(org.data as OrgBilling),
    everydayPence: everydayPence - ai.usedThisMonth,
    setupPence,
    receptionistConversations: (conversations.data as number) - receptionist.usedThisMonth,
    topup: { ai: ai.left, receptionist: receptionist.left },
  };
}

/** The day limits start again, e.g. "1 January". */
export function aiResetDate(now: Date = new Date()): string {
  const [year, month] = now.toLocaleDateString("en-CA", { timeZone: "Europe/London" }).split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

// Fails open: if usage can't be read, the garage keeps working.
async function readUsage(organizationId: string): Promise<AiUsageThisMonth | null> {
  try {
    return await aiUsageThisMonth(organizationId);
  } catch (err) {
    console.error("[ai-allowance] couldn't read usage, allowing", { organizationId, err });
    return null;
  }
}

/** Whether a feature counts towards the everyday limit (and its top-up). */
export const isEverydayAi = (feature: string) => !SETUP_FEATURES.includes(feature) && feature !== "receptionist";

/** Throws AiLimitError when the garage has used this month's AI. */
export async function assertAiAllowance(ctx?: Pick<AiUsageContext, "organizationId" | "feature">): Promise<void> {
  if (!ctx?.organizationId) return;
  const usage = await readUsage(ctx.organizationId);
  if (!usage) return;

  if (SETUP_FEATURES.includes(ctx.feature)) {
    if (usage.setupPence >= SETUP_MONTHLY_PENCE) {
      throw new AiLimitError(
        `The setup assistant has reached its limit for this month. You can carry on with the forms, or use it again from ${aiResetDate()}.`,
      );
    }
    return;
  }
  if (usage.everydayPence >= usage.tier.aiMonthlyPence && usage.topup.ai <= 0) {
    const options = usage.tier.key === "growth" ? "buy more" : "buy more or upgrade";
    throw new AiLimitError(
      `Your garage has used all of this month's AI. It starts again on ${aiResetDate()}. The owner can ${options} in Settings → Billing.`,
    );
  }
}

export async function receptionistPaused(organizationId: string): Promise<boolean> {
  const usage = await readUsage(organizationId);
  return (
    !!usage &&
    usage.receptionistConversations >= usage.tier.receptionistConversations &&
    usage.topup.receptionist <= 0
  );
}

/**
 * Call after recording use: takes whatever part of it went past the monthly
 * allowance out of the garage's top-up. Never throws.
 */
export async function drawTopup(organizationId: string, kind: TopupKind, amount: number): Promise<void> {
  const usage = await readUsage(organizationId);
  if (!usage) return;
  const overLimit =
    kind === "ai"
      ? usage.everydayPence - usage.tier.aiMonthlyPence
      : usage.receptionistConversations - usage.tier.receptionistConversations;
  // Never more than this use, so moving to a smaller plan can't empty a top-up.
  const draw = Math.min(amount, overLimit, usage.topup[kind]);
  if (draw <= 0) return;
  const { error } = await createAdminClient()
    .from("ai_topups")
    .insert({ organization_id: organizationId, kind, amount: -draw });
  if (error) console.error("[ai-allowance] top-up draw failed", { organizationId, kind, draw, error: error.message });
}
