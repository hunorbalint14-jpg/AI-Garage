"use server";

import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe, tenantOrigin } from "@/lib/stripe";
import { logAudit } from "@/lib/audit";
import { tenantPriceId, type TierKey } from "@/lib/tenant-plans";
import { checkoutTrialEnd } from "@/lib/courtesy-trial";
import { AI_TOPUPS, type TopupKind } from "@/lib/ai-topups";
import { aiUsageThisMonth } from "@/lib/ai-allowance";

export type BillingResult = { error: string } | { url: string };

type Admin = ReturnType<typeof createAdminClient>;

// Get (or lazily create) the org's Customer on the PLATFORM Stripe account.
async function ensureTenantCustomer(
  admin: Admin,
  orgId: string,
  orgName: string,
  email: string | undefined,
): Promise<string | null> {
  const { data } = await admin
    .from("organizations")
    .select("tenant_stripe_customer_id")
    .eq("id", orgId)
    .maybeSingle();
  const existing = (data as { tenant_stripe_customer_id: string | null } | null)?.tenant_stripe_customer_id;
  if (existing) return existing;

  const customer = await stripe.customers.create({
    name: orgName,
    email: email ?? undefined,
    metadata: { organization_id: orgId },
  });
  await admin.from("organizations").update({ tenant_stripe_customer_id: customer.id }).eq("id", orgId);
  return customer.id;
}

// Start a platform-account subscription Checkout for a paid tier. Owner only.
export async function startTenantCheckout(
  tier: Exclude<TierKey, "starter">,
  interval: "month" | "year",
): Promise<BillingResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner") return { error: "Only the account owner can manage billing." };

  const priceId = tenantPriceId(tier, interval);
  if (!priceId) return { error: "Online sign-up for this plan isn't configured yet." };

  const admin = createAdminClient();
  const customerId = await ensureTenantCustomer(admin, ctx.organization.id, ctx.organization.name, ctx.user.email);
  if (!customerId) return { error: "Could not start billing. Please try again." };

  // Never create a second subscription. If one is already live, send them to the
  // billing portal to upgrade / downgrade / cancel instead.
  try {
    const existing = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 10 });
    const hasLive = existing.data.some(
      (s) => s.metadata?.kind === "tenant_billing" && ["active", "trialing", "past_due"].includes(s.status),
    );
    if (hasLive) {
      return { error: "You already have an active subscription. Use “Manage billing” to change or cancel your plan." };
    }
  } catch (err) {
    console.error("[tenant-billing] existing-subscription check failed", err);
  }

  // The tenant subdomain is the ORG slug (org-scoped tenancy), not a branch
  // slug — a location slug like "colindale" isn't a valid subdomain.
  const origin = tenantOrigin(ctx.organization.slug);
  const metadata = { kind: "tenant_billing", organization_id: ctx.organization.id, tier };

  // A live courtesy trial carries over: the subscription starts `trialing`
  // until the granted end date, so subscribing early never costs the owner the
  // free months they were given. Read fresh — the staff context's org row is
  // cached and a platform admin may have just granted or ended the trial.
  const { data: trialRow } = await admin
    .from("organizations")
    .select("tenant_trial_end, tenant_subscription_status")
    .eq("id", ctx.organization.id)
    .maybeSingle();
  const trialEnd = trialRow
    ? checkoutTrialEnd(
        trialRow as { tenant_trial_end: string | null; tenant_subscription_status: string | null },
        new Date(),
      )
    : null;

  try {
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      subscription_data: { metadata, ...(trialEnd ? { trial_end: trialEnd } : {}) },
      metadata,
      success_url: `${origin}/staff/settings/billing?upgraded=1`,
      cancel_url: `${origin}/staff/settings/billing`,
    });

    await logAudit({
      organizationId: ctx.organization.id,
      actorUserId: ctx.user.id,
      actorEmail: ctx.user.email ?? null,
      action: "tenant.subscribe",
      entityType: "organization",
      entityId: ctx.organization.id,
      metadata: {
        tier,
        interval,
        ...(trialEnd ? { trial_carried_to: new Date(trialEnd * 1000).toISOString() } : {}),
      },
    });

    if (!session.url) return { error: "Stripe did not return a checkout URL." };
    return { url: session.url };
  } catch (err) {
    console.error("[tenant-billing] checkout create failed", err);
    return { error: "Could not start the subscription. Please try again later." };
  }
}

// One-off card payment for a prepaid AI top-up, on any plan. Owner only. The
// credit is added once Stripe confirms the payment (recordAiTopup).
export async function startAiTopupCheckout(kind: TopupKind): Promise<BillingResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner") return { error: "Only the account owner can manage billing." };
  if (!Object.hasOwn(AI_TOPUPS, kind)) return { error: "Unknown top-up." };
  const pack = AI_TOPUPS[kind];

  const origin = tenantOrigin(ctx.organization.slug);
  try {
    if (kind === "receptionist") {
      const { tier } = await aiUsageThisMonth(ctx.organization.id);
      if (tier.receptionistConversations === 0) return { error: "The AI receptionist is part of the Growth plan." };
    }
    const customerId = await ensureTenantCustomer(
      createAdminClient(),
      ctx.organization.id,
      ctx.organization.name,
      ctx.user.email,
    );
    if (!customerId) return { error: "Could not start the payment. Please try again." };
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer: customerId,
      // Card only: it's confirmed straight away, so there's no unpaid state to handle.
      allowed_payment_method_types: ["card"],
      line_items: [
        {
          price_data: { currency: "gbp", unit_amount: pack.pricePence, product_data: { name: `Top-up: ${pack.name}` } },
          quantity: 1,
        },
      ],
      metadata: { kind: "ai_topup", organization_id: ctx.organization.id, topup: kind },
      success_url: `${origin}/staff/settings/billing?topup={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/staff/settings/billing`,
    });
    if (!session.url) return { error: "Stripe did not return a checkout URL." };
    return { url: session.url };
  } catch (err) {
    console.error("[tenant-billing] AI top-up checkout failed", err);
    return { error: "Could not start the payment. Please try again later." };
  }
}

// Open the Stripe Billing Portal so the owner can update their card, switch tier,
// or cancel. Owner only.
export async function openBillingPortal(): Promise<BillingResult> {
  const ctx = await requireStaffContext();
  if (ctx.orgRole !== "owner") return { error: "Only the account owner can manage billing." };

  const admin = createAdminClient();
  const { data } = await admin
    .from("organizations")
    .select("tenant_stripe_customer_id")
    .eq("id", ctx.organization.id)
    .maybeSingle();
  const customerId = (data as { tenant_stripe_customer_id: string | null } | null)?.tenant_stripe_customer_id;
  if (!customerId) return { error: "No billing account yet — subscribe to a plan first." };

  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${tenantOrigin(ctx.organization.slug)}/staff/settings/billing?upgraded=1`,
    });
    return { url: session.url };
  } catch (err) {
    console.error("[tenant-billing] portal create failed", err);
    return { error: "Could not open the billing portal. Please try again later." };
  }
}
