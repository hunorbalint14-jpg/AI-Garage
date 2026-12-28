import type Stripe from "stripe";
import type { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { sendAiTopupReceipt } from "@/lib/subscription-receipts";

type Admin = ReturnType<typeof createAdminClient>;

export type TopupKind = "ai" | "receptionist";

// `amount` is what lands in ai_topups: pence of AI cost (200p is about 1,000
// uses at 0.2p each) or receptionist conversations.
export const AI_TOPUPS: Record<TopupKind, { name: string; amount: number; pricePence: number }> = {
  ai: { name: "1,000 AI uses", amount: 200, pricePence: 500 },
  receptionist: { name: "25 AI receptionist conversations", amount: 25, pricePence: 2500 },
};

const DUPLICATE = "23505";

/**
 * Adds a paid top-up and emails the receipt, once however often it's called. True when the credit is
 * there. Throws if it can't be saved, so Stripe sends the notice again. Only
 * pass a session from the platform account: a garage controls its own account's metadata.
 */
export async function recordAiTopup(admin: Admin, session: Stripe.Checkout.Session): Promise<boolean> {
  if (session.metadata?.kind !== "ai_topup" || session.payment_status !== "paid") return false;
  const organizationId = session.metadata.organization_id;
  const kind = session.metadata.topup as TopupKind;
  const pack = AI_TOPUPS[kind];
  const paymentIntent =
    typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!organizationId || !pack || !paymentIntent) throw new Error(`AI top-up ${session.id} can't be matched`);

  const { error } = await admin.from("ai_topups").insert({
    organization_id: organizationId,
    kind,
    amount: pack.amount,
    price_pence: session.amount_total,
    stripe_ref: paymentIntent,
  });
  if (error?.code === DUPLICATE) return true;
  if (error) throw new Error(error.message);

  await logAudit({
    organizationId,
    action: "tenant.ai_topup",
    entityType: "organization",
    entityId: organizationId,
    metadata: { topup: pack.name, price_pence: session.amount_total },
  });
  await sendAiTopupReceipt(admin, {
    organizationId,
    name: pack.name,
    pricePence: session.amount_total ?? pack.pricePence,
    email: session.customer_details?.email,
  });
  return true;
}

/**
 * Takes back a fully refunded top-up. Anything already used leaves the balance
 * below zero, and the next top-up pays that off first.
 * shortcut: partial refunds and card disputes leave the credit in place, handle them if they happen.
 */
export async function refundAiTopup(admin: Admin, paymentIntent: string): Promise<void> {
  const { data, error } = await admin
    .from("ai_topups")
    .select("organization_id, kind, amount")
    .eq("stripe_ref", paymentIntent)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return;
  const { error: insertError } = await admin.from("ai_topups").insert({
    organization_id: data.organization_id,
    kind: data.kind,
    amount: -Number(data.amount),
    stripe_ref: `refund:${paymentIntent}`,
  });
  if (insertError && insertError.code !== DUPLICATE) throw new Error(insertError.message);
}
