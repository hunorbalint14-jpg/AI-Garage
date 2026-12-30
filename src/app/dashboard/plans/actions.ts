"use server";

import { revalidatePath } from "next/cache";
import { getPortalContext } from "@/lib/portal-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe, tenantOrigin } from "@/lib/stripe";
import { logAudit } from "@/lib/audit";
import {
  alreadyOnPlan,
  ensurePlanStripePrices,
  planPriceForInterval,
  type ServicePlanRow,
  type PlanInterval,
} from "@/lib/service-plans";
import { effectiveFeePercent, type OrgBilling } from "@/lib/tenant-plans";
import type Stripe from "stripe";

export type SubscribeResult = { error: string } | { url: string };
export type CancelResult = { error: string } | { success: true };
export type CancelRefundResult = { error: string } | { success: true; refundedPence: number };

// Refund up to `amountPence` (the unspent prepaid balance) across a Stripe
// subscription's paid charges on the garage's connected account, newest first.
// Per docs/ai-garage-policy-build-spec.md §6. Never throws — returns how much
// was actually refunded so the caller can surface a shortfall.
async function refundUnspentAcrossCharges(
  stripeSubId: string,
  amountPence: number,
  stripeAccountId: string,
): Promise<{ refundedPence: number; refundIds: string[] }> {
  if (amountPence <= 0) return { refundedPence: 0, refundIds: [] };
  let remaining = amountPence;
  const refundIds: string[] = [];
  let invoices: Stripe.Invoice[] = [];
  try {
    const list = await stripe.invoices.list(
      { subscription: stripeSubId, status: "paid", limit: 100, expand: ["data.payments"] },
      { stripeAccount: stripeAccountId },
    );
    invoices = list.data;
  } catch (err) {
    console.error("[plans] list invoices for refund failed", err);
    return { refundedPence: 0, refundIds: [] };
  }
  // Stripe keeps an invoice's PaymentIntent on its payments, not the invoice.
  for (const payment of invoices.flatMap((inv) => inv.payments?.data ?? [])) {
    if (remaining <= 0) break;
    const piRaw = payment.payment.payment_intent;
    const pi = typeof piRaw === "string" ? piRaw : piRaw?.id ?? null;
    const paid = payment.amount_paid ?? 0;
    if (payment.status !== "paid" || !pi || paid <= 0) continue;
    const amount = Math.min(remaining, paid);
    try {
      const r = await stripe.refunds.create(
        { payment_intent: pi, amount, metadata: { plan_refund: "unspent", subscription: stripeSubId } },
        { stripeAccount: stripeAccountId },
      );
      refundIds.push(r.id);
      remaining -= amount;
    } catch (err) {
      console.error("[plans] unspent refund chunk failed", { invoice: payment.invoice, err });
    }
  }
  if (remaining > 0) {
    console.error("[plans] unspent balance not fully refunded", { subscription: stripeSubId, owedPence: amountPence, shortPence: remaining });
  }
  return { refundedPence: amountPence - remaining, refundIds };
}

const PLAN_SELECT =
  "id, location_id, name, description, price_monthly_pence, price_annual_pence, stripe_product_id, stripe_price_monthly_id, stripe_price_annual_id, active";

// Start a Stripe subscription Checkout for the signed-in customer. The
// Product/Price/Customer/Subscription all live on the garage's connected
// account; the platform fee is taken via application_fee_percent. The
// plan_subscriptions row is written by the webhook on checkout.session.completed.
export async function subscribeToPlan(planId: string, interval: PlanInterval): Promise<SubscribeResult> {
  const { location, customer } = await getPortalContext();
  if (!customer) return { error: "We couldn't find your customer record." };
  if (interval !== "month" && interval !== "year") return { error: "Invalid billing option." };

  const admin = createAdminClient();

  const { data: planRow } = await admin
    .from("service_plans")
    .select(PLAN_SELECT)
    .eq("id", planId)
    .eq("organization_id", location.organization.id)
    .maybeSingle();
  const plan = planRow as ServicePlanRow | null;
  if (!plan || !plan.active) return { error: "This plan isn't available." };

  const held = await alreadyOnPlan(admin, customer.id, plan.id);
  if (held) return { error: held };

  const priced = planPriceForInterval(plan, interval);
  if (!priced) return { error: "That billing option isn't available for this plan." };

  const { data: orgRow } = await admin
    .from("organizations")
    .select("stripe_account_id, stripe_charges_enabled, tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end")
    .eq("id", location.organization.id)
    .maybeSingle();
  const org = orgRow as
    | ({ stripe_account_id: string | null; stripe_charges_enabled: boolean | null } & OrgBilling)
    | null;
  if (!org?.stripe_account_id || !org.stripe_charges_enabled) {
    return { error: "This garage hasn't finished setting up online payments yet." };
  }

  // Resolve the Stripe Price id, creating it on the connected account if a staff
  // member drafted the plan before Stripe onboarding completed.
  let priceId = priced.stripePriceId;
  if (!priceId) {
    try {
      const ids = await ensurePlanStripePrices(admin, plan, org.stripe_account_id);
      priceId = interval === "month" ? ids.stripe_price_monthly_id : ids.stripe_price_annual_id;
    } catch (err) {
      console.error("[plans] ensurePlanStripePrices at subscribe failed", err);
      return { error: "Could not start the subscription. Please try again later." };
    }
  }
  if (!priceId) return { error: "That billing option isn't available for this plan." };

  // Subdomain is the ORG slug (org-scoped tenancy), not the branch slug.
  const origin = tenantOrigin(location.organization.slug);
  const metadata = {
    kind: "service_plan",
    service_plan_id: plan.id,
    customer_id: customer.id,
    // The plan's own branch is the servicing location — the webhook stamps this
    // onto plan_subscriptions.location_id. May differ from the portal's primary
    // location in a multi-location org.
    location_id: plan.location_id,
    interval,
  };

  try {
    const session = await stripe.checkout.sessions.create(
      {
        mode: "subscription",
        customer_email: customer.email ?? undefined,
        line_items: [{ price: priceId, quantity: 1 }],
        subscription_data: {
          // The garage's rate today; cron/service-plans moves it when their own plan changes.
          application_fee_percent: effectiveFeePercent(org) || undefined,
          metadata,
        },
        metadata,
        success_url: `${origin}/dashboard/plans?subscribed=1`,
        cancel_url: `${origin}/dashboard/plans`,
      },
      { stripeAccount: org.stripe_account_id },
    );

    await logAudit({
      organizationId: location.organization.id,
      actorUserId: customer.user_id,
      actorEmail: customer.email ?? null,
      action: "plan.subscribe",
      entityType: "service_plan",
      entityId: plan.id,
      metadata: { interval, checkout_session_id: session.id },
    });

    if (!session.url) return { error: "Stripe did not return a checkout URL." };
    return { url: session.url };
  } catch (err) {
    console.error("[plans] subscribe checkout create failed", err);
    return { error: "Could not start the subscription. Please try again later." };
  }
}

// Cancel at period end (the membership keeps its benefits until the paid period
// runs out). The webhook's customer.subscription.updated also reflects this.
export async function cancelSubscription(subscriptionRowId: string): Promise<CancelResult> {
  const { location, customer } = await getPortalContext();
  if (!customer) return { error: "We couldn't find your customer record." };

  const admin = createAdminClient();
  const { data: subRow } = await admin
    .from("plan_subscriptions")
    .select("id, stripe_subscription_id, customer_id")
    .eq("id", subscriptionRowId)
    .maybeSingle();
  const sub = subRow as
    | { id: string; stripe_subscription_id: string | null; customer_id: string | null }
    | null;
  if (!sub || sub.customer_id !== customer.id || !sub.stripe_subscription_id) {
    return { error: "Subscription not found." };
  }

  const { data: orgRow } = await admin
    .from("organizations")
    .select("stripe_account_id")
    .eq("id", location.organization.id)
    .maybeSingle();
  const acct = (orgRow as { stripe_account_id: string | null } | null)?.stripe_account_id;
  if (!acct) return { error: "Subscription not found." };

  try {
    await stripe.subscriptions.update(
      sub.stripe_subscription_id,
      { cancel_at_period_end: true },
      { stripeAccount: acct },
    );
    await admin
      .from("plan_subscriptions")
      .update({ cancel_at_period_end: true, updated_at: new Date().toISOString() })
      .eq("id", sub.id);

    await logAudit({
      organizationId: location.organization.id,
      actorUserId: customer.user_id,
      actorEmail: customer.email ?? null,
      action: "plan.cancel",
      entityType: "service_plan",
      entityId: sub.id,
      metadata: { stripe_subscription_id: sub.stripe_subscription_id },
    });

    revalidatePath("/dashboard/plans");
    return { success: true };
  } catch (err) {
    console.error("[plans] cancel failed", err);
    return { error: "Could not cancel right now. Please try again later." };
  }
}

// Immediate cancellation with the §6 refund: stop the plan now and refund the
// unspent prepaid balance = payments-in − value drawn at walk-in price. Used for
// the 14-day cooling-off and for getting out of an annual (prepaid) term. The
// funding gate guarantees the customer never drew more than they paid, so the
// unspent figure is never negative and the garage is never out of pocket.
export async function cancelSubscriptionWithRefund(subscriptionRowId: string): Promise<CancelRefundResult> {
  const { location, customer } = await getPortalContext();
  if (!customer) return { error: "We couldn't find your customer record." };

  const admin = createAdminClient();
  const { data: subRow } = await admin
    .from("plan_subscriptions")
    .select("id, stripe_subscription_id, customer_id, paid_in_pence")
    .eq("id", subscriptionRowId)
    .maybeSingle();
  const sub = subRow as
    | { id: string; stripe_subscription_id: string | null; customer_id: string | null; paid_in_pence: number | null }
    | null;
  if (!sub || sub.customer_id !== customer.id || !sub.stripe_subscription_id) {
    return { error: "Subscription not found." };
  }

  const { data: orgRow } = await admin
    .from("organizations")
    .select("stripe_account_id")
    .eq("id", location.organization.id)
    .maybeSingle();
  const acct = (orgRow as { stripe_account_id: string | null } | null)?.stripe_account_id;
  if (!acct) return { error: "Subscription not found." };

  // Value drawn at walk-in price (reserved + consumed).
  const { data: usage } = await admin
    .from("plan_service_usage")
    .select("walk_in_pence")
    .eq("plan_subscription_id", sub.id)
    .in("status", ["reserved", "consumed"]);
  const valueDrawnPence = ((usage ?? []) as { walk_in_pence: number }[]).reduce((s, u) => s + Number(u.walk_in_pence), 0);
  const unspentPence = Math.max(0, Number(sub.paid_in_pence ?? 0) - valueDrawnPence);

  try {
    await stripe.subscriptions.cancel(sub.stripe_subscription_id, undefined, { stripeAccount: acct });
  } catch (err) {
    console.error("[plans] immediate cancel failed", err);
    return { error: "Could not cancel right now. Please try again later." };
  }

  const { refundedPence } = await refundUnspentAcrossCharges(sub.stripe_subscription_id, unspentPence, acct);

  await admin
    .from("plan_subscriptions")
    .update({ status: "canceled", cancel_at_period_end: false, updated_at: new Date().toISOString() })
    .eq("id", sub.id);

  await logAudit({
    organizationId: location.organization.id,
    actorUserId: customer.user_id,
    actorEmail: customer.email ?? null,
    action: "plan.cancel",
    entityType: "service_plan",
    entityId: sub.id,
    metadata: {
      stripe_subscription_id: sub.stripe_subscription_id,
      immediate: true,
      unspent_pence: unspentPence,
      refunded_pence: refundedPence,
      value_drawn_pence: valueDrawnPence,
    },
  });

  revalidatePath("/dashboard/plans");
  return { success: true, refundedPence };
}
