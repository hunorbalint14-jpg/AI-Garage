import { createAdminClient } from "@/lib/supabase/admin";
import { aiResetDate, allowanceTier } from "@/lib/ai-allowance";
import { notifyGarage } from "@/lib/notify-garage";
import type { OrgBilling, TierConfig } from "@/lib/tenant-plans";

// Each garage's monthly texts. sendSms and sendWhatsApp take every message out
// of it first, because we pay Twilio for each one. The AI receptionist's own
// messages don't count: receptionistConversations limits those.

const GSM = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;

/** Typographic punctuation and pins cost more than twice as much to send as plain ones. */
export const plainText = (s: string) =>
  s
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/\u00a0/g, " ")
    .replace(/📍 ?/gu, "");

/** How many texts Twilio charges for. One character outside the basic set, such as an emoji, makes every part shorter. */
export function textParts(written: string): number {
  const body = plainText(written);
  const basic = GSM.test(body);
  const length = basic ? body.length + (body.match(/[\^{}\\[~\]|€]/g)?.length ?? 0) : body.length;
  const [single, part] = basic ? [160, 153] : [70, 67];
  return length <= single ? 1 : Math.ceil(length / part);
}

async function plan(organizationId: string): Promise<TierConfig> {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end")
    .eq("id", organizationId)
    .single();
  if (error) throw new Error(error.message);
  return allowanceTier(data as OrgBilling);
}

export async function textsThisMonth(organizationId: string): Promise<{ used: number; limit: number }> {
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/London" }).slice(0, 7);
  const [tier, usage] = await Promise.all([
    plan(organizationId),
    createAdminClient()
      .from("text_usage")
      .select("used")
      .eq("organization_id", organizationId)
      .eq("month", `${month}-01`)
      .maybeSingle(),
  ]);
  if (usage.error) throw new Error(usage.error.message);
  return { used: (usage.data as { used: number } | null)?.used ?? 0, limit: tier.textsMonthly };
}

async function tellGarage(organizationId: string, message: string): Promise<void> {
  const { data } = await createAdminClient()
    .from("locations")
    .select("id")
    .eq("organization_id", organizationId)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (!data) return;
  await notifyGarage({
    to: "managers",
    organizationId,
    userId: null,
    locationId: (data as { id: string }).id,
    kind: "texts.limit",
    subject: "This month's texts have run out",
    text: `${message}\n\nCustomers with an email address still get their emails. Anyone with only a phone number won't hear from you automatically, so give them a call.`,
    href: "/staff/settings/billing",
  });
}

/**
 * Takes `count` texts out of this month's allowance. Returns why not when it
 * can't, in words that are safe to show to staff. Stops the text if usage can't
 * be read: unlike AI, we pay for each one.
 */
export async function takeTexts(organizationId: string, count: number): Promise<string | null> {
  try {
    const tier = await plan(organizationId);
    const { data, error } = await createAdminClient().rpc("use_texts", {
      p_organization_id: organizationId,
      p_count: count,
      p_limit: tier.textsMonthly,
    });
    if (error) throw new Error(error.message);
    if (data === "ok") return null;
    const upgrade = tier.key === "growth" ? "" : " The owner can upgrade in Settings → Billing for more.";
    const message = `Your garage has used this month's texts. They start again on ${aiResetDate()}.${upgrade}`;
    if (data === "first_refusal") {
      await tellGarage(organizationId, message).catch((err) =>
        console.error("[text-allowance] garage not told", { organizationId, err }),
      );
    }
    return message;
  } catch (err) {
    console.error("[text-allowance] couldn't count a text, so it wasn't sent", { organizationId, err });
    return "Couldn't send the text. Try again in a minute.";
  }
}

/** Puts back texts that Twilio refused. Never throws. */
export async function returnTexts(organizationId: string, count: number): Promise<void> {
  const { error } = await createAdminClient().rpc("use_texts", {
    p_organization_id: organizationId,
    p_count: -count,
    p_limit: 0,
  });
  if (error) console.error("[text-allowance] texts not put back", { organizationId, count, error: error.message });
}
