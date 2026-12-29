import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

// Platform fee skimmed from each garage's subscription revenue — same rate as
// the one-off payment path (STRIPE_PLATFORM_FEE_PERCENT, default 2%), applied
// as subscription_data.application_fee_percent at checkout.
export const PLATFORM_FEE_PERCENT = Number(process.env.STRIPE_PLATFORM_FEE_PERCENT ?? "2");

export type PlanInterval = "month" | "year";

export type ServicePlanRow = {
  id: string;
  location_id: string;
  name: string;
  description: string | null;
  price_monthly_pence: number | null;
  price_annual_pence: number | null;
  stripe_product_id: string | null;
  stripe_price_monthly_id: string | null;
  stripe_price_annual_id: string | null;
  active: boolean;
  discount_type: DiscountType;
  discount_value: number;
};

export type DiscountType = "none" | "percent" | "fixed";
export type DiscountConfig = { type: DiscountType; value: number };

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// The discount amount a config takes off a given base (pre-VAT). Percent →
// base*value/100; fixed → value clamped to the base; none / non-positive → 0.
export function computeMemberDiscount(base: number, cfg: DiscountConfig): number {
  if (base <= 0 || cfg.value <= 0) return 0;
  if (cfg.type === "percent") return round2((base * cfg.value) / 100);
  if (cfg.type === "fixed") return round2(Math.min(cfg.value, base));
  return 0;
}

// Recompute VAT + total after a discount. VAT is charged on the discounted net.
export function applyInvoiceTotals({
  subtotal,
  discountAmount,
  vatRate,
}: {
  subtotal: number;
  discountAmount: number;
  vatRate: number;
}): { vatAmount: number; total: number } {
  const net = round2(subtotal - discountAmount);
  const vatAmount = round2((net * vatRate) / 100);
  const total = round2(net + vatAmount);
  return { vatAmount, total };
}

// A short human label for an applied discount, e.g. "Gold plan – 10%".
export function discountDescription(planName: string, cfg: DiscountConfig): string {
  const suffix =
    cfg.type === "percent"
      ? `${cfg.value}%`
      : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(cfg.value);
  return `${planName} – ${suffix}`;
}

// Which pence amount + Stripe price id back a given interval. Null when the plan
// isn't priced for that interval.
export function planPriceForInterval(
  plan: Pick<
    ServicePlanRow,
    "price_monthly_pence" | "price_annual_pence" | "stripe_price_monthly_id" | "stripe_price_annual_id"
  >,
  interval: PlanInterval,
): { pence: number; stripePriceId: string | null } | null {
  if (interval === "month") {
    if (plan.price_monthly_pence == null) return null;
    return { pence: plan.price_monthly_pence, stripePriceId: plan.stripe_price_monthly_id };
  }
  if (plan.price_annual_pence == null) return null;
  return { pence: plan.price_annual_pence, stripePriceId: plan.stripe_price_annual_id };
}

const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  trialing: "Trial",
  past_due: "Payment overdue",
  unpaid: "Unpaid",
  canceled: "Cancelled",
  incomplete: "Pending",
  incomplete_expired: "Expired",
  paused: "Paused",
};

export function subscriptionStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

// A subscription is "live" (grants membership) while active or trialing.
export function isSubscriptionLive(status: string): boolean {
  return status === "active" || status === "trialing";
}

// Stripe is still billing it, or retrying a failed card: a second subscription
// to the same plan would charge the customer twice.
export function isSubscriptionBilling(status: string): boolean {
  return isSubscriptionLive(status) || status === "past_due" || status === "unpaid";
}

/** Why this customer can't start this plan now, or null when they can. */
export async function alreadyOnPlan(admin: Admin, customerId: string, planId: string): Promise<string | null> {
  const { data, error } = await admin
    .from("plan_subscriptions")
    .select("status")
    .eq("customer_id", customerId)
    .eq("service_plan_id", planId);
  if (error) return "Could not start the subscription. Please try again later.";
  const held = (data ?? []).find((s) => isSubscriptionBilling(s.status));
  if (!held) return null;
  return isSubscriptionLive(held.status)
    ? "You already have this plan."
    : "You already have this plan, but its last payment failed. Contact the garage to sort out the payment.";
}

// Lazily create the Stripe Product + Price(s) for a plan on the garage's
// connected account, then persist the ids. Idempotent: skips any id already
// stored. Throws on Stripe failure so the caller surfaces it.
export async function ensurePlanStripePrices(
  admin: Admin,
  plan: ServicePlanRow,
  stripeAccountId: string,
): Promise<{
  stripe_product_id: string;
  stripe_price_monthly_id: string | null;
  stripe_price_annual_id: string | null;
}> {
  const opts = { stripeAccount: stripeAccountId };
  let productId = plan.stripe_product_id;
  let monthlyId = plan.stripe_price_monthly_id;
  let annualId = plan.stripe_price_annual_id;

  if (!productId) {
    const product = await stripe.products.create(
      { name: plan.name, description: plan.description ?? undefined },
      opts,
    );
    productId = product.id;
  }

  if (plan.price_monthly_pence != null && !monthlyId) {
    const price = await stripe.prices.create(
      {
        product: productId,
        currency: "gbp",
        unit_amount: plan.price_monthly_pence,
        recurring: { interval: "month" },
      },
      opts,
    );
    monthlyId = price.id;
  }
  if (plan.price_annual_pence != null && !annualId) {
    const price = await stripe.prices.create(
      {
        product: productId,
        currency: "gbp",
        unit_amount: plan.price_annual_pence,
        recurring: { interval: "year" },
      },
      opts,
    );
    annualId = price.id;
  }

  const changed =
    productId !== plan.stripe_product_id ||
    monthlyId !== plan.stripe_price_monthly_id ||
    annualId !== plan.stripe_price_annual_id;
  if (changed) {
    await admin
      .from("service_plans")
      .update({
        stripe_product_id: productId,
        stripe_price_monthly_id: monthlyId,
        stripe_price_annual_id: annualId,
      })
      .eq("id", plan.id);
  }

  return {
    stripe_product_id: productId,
    stripe_price_monthly_id: monthlyId,
    stripe_price_annual_id: annualId,
  };
}

// Upsert a plan_subscriptions row from a Stripe Subscription (idempotent on
// stripe_subscription_id). Reads the metadata we stamped at checkout to map the
// plan / customer / location; the period end lives on the subscription item in
// this API version. Never throws — returns ok/false.
export async function recordSubscriptionFromStripe(
  admin: Admin,
  sub: Stripe.Subscription,
): Promise<{ ok: boolean; retry?: boolean }> {
  try {
    const meta = sub.metadata ?? {};
    const item = sub.items?.data?.[0];
    const periodEndUnix = item?.current_period_end ?? null;
    const itemInterval = item?.price?.recurring?.interval;
    const interval =
      itemInterval === "year" || meta.interval === "year"
        ? "year"
        : itemInterval === "month" || meta.interval === "month"
          ? "month"
          : null;
    const customerId =
      typeof sub.customer === "string" ? sub.customer : (sub.customer?.id ?? null);

    const locationId = meta.location_id || null;
    // location_id is NOT NULL in the table. Our own checkouts always stamp it;
    // bail rather than violate the constraint on a foreign subscription.
    if (!locationId) {
      console.error("[service-plans] subscription missing location metadata", { sub: sub.id });
      return { ok: false };
    }

    const { error } = await admin.from("plan_subscriptions").upsert(
      {
        location_id: locationId,
        service_plan_id: meta.service_plan_id || null,
        customer_id: meta.customer_id || null,
        stripe_subscription_id: sub.id,
        stripe_customer_id: customerId,
        interval,
        status: sub.status,
        current_period_end: periodEndUnix
          ? new Date(periodEndUnix * 1000).toISOString()
          : null,
        cancel_at_period_end: !!sub.cancel_at_period_end,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "stripe_subscription_id" },
    );
    if (error) {
      console.error("[service-plans] plan_subscriptions upsert failed", {
        sub: sub.id,
        error: error.message,
      });
      // Bad data (class 22) or a deleted customer or plan (23) fails every time.
      return { ok: false, retry: !/^2[23]/.test(error.code ?? "") };
    }

    // Onboarding gate (docs/ai-garage-policy-build-spec.md §3.1): the first
    // covered draw is no earlier than 12 months after signup, unless staff later
    // mark "enrolled right after a service+MOT". Set once, on first insert (while
    // still null) so renewals don't move it.
    const startMs = sub.created ? sub.created * 1000 : Date.now();
    const benefitsStart = new Date(startMs);
    benefitsStart.setMonth(benefitsStart.getMonth() + 12);
    await admin
      .from("plan_subscriptions")
      .update({ benefits_start_at: benefitsStart.toISOString() })
      .eq("stripe_subscription_id", sub.id)
      .is("benefits_start_at", null);

    return { ok: true };
  } catch (err) {
    console.error("[service-plans] recordSubscriptionFromStripe threw", err);
    return { ok: false, retry: true };
  }
}

// ── Booking-time coverage: the prepayment funding gate ───────────────────────
// docs/ai-garage-policy-build-spec.md §3.1: a covered service is only free once
// the customer's cumulative payments-in cover the cumulative value drawn (at
// walk-in price), AND the per-period allowance has room, AND we're past the
// onboarding gate (benefits_start_at). Otherwise the live plan's discount
// applies; a non-member / expired / arrears plan pays full price.

export type PlanState = {
  subscriptionId: string;
  planName: string;
  currentPeriodEnd: string | null;
  benefitsStartAt: string | null;
  paidInPence: number;
  valueDrawnPence: number; // lifetime cumulative, at walk-in price
  discount: DiscountConfig | null;
  remaining: Map<string, number>; // qty left per included service_id, this period
};

// The customer's current membership state at this location, with everything the
// booking flow needs: funding (paid-in vs value-drawn), the onboarding gate, and
// the per-period included-service allowance. Null if no live subscription.
export async function getCustomerPlanState(
  admin: Admin,
  customerId: string,
  locationId: string,
): Promise<PlanState | null> {
  const { data } = await admin
    .from("plan_subscriptions")
    .select(
      "id, status, current_period_end, paid_in_pence, benefits_start_at, created_at, service_plan:service_plans(id, name, discount_type, discount_value)",
    )
    .eq("customer_id", customerId)
    .eq("location_id", locationId)
    .in("status", ["active", "trialing"])
    .order("created_at", { ascending: false });

  const rows = (data ?? []) as unknown as {
    id: string;
    current_period_end: string | null;
    paid_in_pence: number | null;
    benefits_start_at: string | null;
    service_plan: { id: string; name: string; discount_type: string; discount_value: number } | null;
  }[];
  const row = rows.find((r) => r.service_plan);
  if (!row || !row.service_plan) return null;
  const sp = row.service_plan;

  const [{ data: itemRows }, { data: usageRows }] = await Promise.all([
    admin.from("service_plan_items").select("service_id, quantity_per_period").eq("service_plan_id", sp.id),
    admin
      .from("plan_service_usage")
      .select("service_id, covered_qty, walk_in_pence, period_end, status")
      .eq("plan_subscription_id", row.id)
      .in("status", ["reserved", "consumed"]),
  ]);

  const usage = (usageRows ?? []) as {
    service_id: string;
    covered_qty: number;
    walk_in_pence: number;
    period_end: string | null;
    status: string;
  }[];

  // Lifetime value drawn (for the funding gate + cancel refund).
  const valueDrawnPence = usage.reduce((s, u) => s + Number(u.walk_in_pence), 0);

  // Per-period usage per service (allowance resets each period).
  const usedThisPeriod = new Map<string, number>();
  for (const u of usage) {
    if (row.current_period_end && u.period_end === row.current_period_end) {
      usedThisPeriod.set(u.service_id, (usedThisPeriod.get(u.service_id) ?? 0) + Number(u.covered_qty));
    }
  }
  const remaining = new Map<string, number>();
  for (const i of (itemRows ?? []) as { service_id: string; quantity_per_period: number }[]) {
    remaining.set(i.service_id, Math.max(0, Number(i.quantity_per_period) - (usedThisPeriod.get(i.service_id) ?? 0)));
  }

  const discount =
    sp.discount_type !== "none" && Number(sp.discount_value) > 0
      ? { type: sp.discount_type as DiscountType, value: Number(sp.discount_value) }
      : null;

  return {
    subscriptionId: row.id,
    planName: sp.name,
    currentPeriodEnd: row.current_period_end,
    benefitsStartAt: row.benefits_start_at,
    paidInPence: Number(row.paid_in_pence ?? 0),
    valueDrawnPence,
    discount,
    remaining,
  };
}

export type Coverage =
  | { kind: "covered"; planName: string }
  | { kind: "discount"; config: DiscountConfig; planName: string }
  | { kind: "full" };

// The single booking decision for one service. `pricePence` is the walk-in price.
export function evaluateCoverage(
  state: PlanState | null,
  service: { id: string; pricePence: number },
): Coverage {
  if (!state) return { kind: "full" };

  const inBundle = state.remaining.has(service.id);
  const hasRoom = (state.remaining.get(service.id) ?? 0) > 0;
  const funded = state.paidInPence >= state.valueDrawnPence + service.pricePence;
  const pastGate = !state.benefitsStartAt || Date.now() >= new Date(state.benefitsStartAt).getTime();

  if (inBundle && hasRoom && funded && pastGate && state.currentPeriodEnd) {
    return { kind: "covered", planName: state.planName };
  }
  if (state.discount) return { kind: "discount", config: state.discount, planName: state.planName };
  return { kind: "full" };
}

export type CoverableLine = { service_id: string | null; quantity: number; unit_price: number; vatRate: number };

// The same decision for a job's invoice lines, one unit at a time, so each unit
// covered counts against the funding gate and allowance for the next. The credit
// is net (invoice lines are); the value drawn is the walk-in price inc VAT, as
// at booking.
export function coverInvoiceLines(
  state: PlanState,
  lines: CoverableLine[],
): { coveredValue: number; perService: Map<string, { qty: number; walkInPence: number }> } {
  const remaining = new Map(state.remaining);
  const perService = new Map<string, { qty: number; walkInPence: number }>();
  let valueDrawnPence = state.valueDrawnPence;
  let coveredValue = 0;
  for (const line of lines) {
    const id = line.service_id;
    if (!id || !(line.unit_price > 0)) continue; // £0 lines must not use up allowance
    let left = line.quantity;
    while (left > 0) {
      const allowance = remaining.get(id) ?? 0;
      const qty = Math.min(1, left, allowance);
      const pricePence = Math.round(qty * line.unit_price * (100 + line.vatRate));
      if (evaluateCoverage({ ...state, remaining, valueDrawnPence }, { id, pricePence }).kind !== "covered") break;
      const drawn = perService.get(id) ?? { qty: 0, walkInPence: 0 };
      perService.set(id, { qty: drawn.qty + qty, walkInPence: drawn.walkInPence + pricePence });
      coveredValue = round2(coveredValue + qty * line.unit_price);
      valueDrawnPence += pricePence;
      remaining.set(id, allowance - qty);
      left -= qty;
    }
  }
  return { coveredValue, perService };
}

// Reserve one unit of included-service allowance against a booking (status
// 'reserved'). The walk-in value is recorded for the funding gate + refund.
export async function reserveCoverage(
  admin: Admin,
  state: PlanState,
  service: { id: string; pricePence: number },
  bookingId: string,
): Promise<void> {
  await admin.from("plan_service_usage").insert({
    plan_subscription_id: state.subscriptionId,
    service_id: service.id,
    booking_id: bookingId,
    period_end: state.currentPeriodEnd,
    covered_qty: 1,
    walk_in_pence: service.pricePence,
    status: "reserved",
  });
}

// Release a booking's reservations (cancel / no-show) — frees the allowance and
// removes the drawn value from the funding total.
export async function releaseCoverage(admin: Admin, bookingId: string): Promise<void> {
  await admin
    .from("plan_service_usage")
    .update({ status: "released" })
    .eq("booking_id", bookingId)
    .eq("status", "reserved");
}

// Finalise a covered booking's reservations at invoice time (reserved →
// consumed). Returns the £ value covered (for the invoice's membership credit).
export async function finalizeCoverage(admin: Admin, bookingId: string, invoiceId: string): Promise<number> {
  const { data } = await admin
    .from("plan_service_usage")
    .select("walk_in_pence")
    .eq("booking_id", bookingId)
    .eq("status", "reserved");
  const coveredPence = ((data ?? []) as { walk_in_pence: number }[]).reduce((s, r) => s + Number(r.walk_in_pence), 0);
  await admin
    .from("plan_service_usage")
    .update({ status: "consumed", invoice_id: invoiceId })
    .eq("booking_id", bookingId)
    .eq("status", "reserved");
  return round2(coveredPence / 100);
}

// §6 cancellation refund: unspent balance = payments-in − value drawn at walk-in
// price, in pence, never negative (the funding gate keeps it non-negative).
export function computeCancellationRefund(state: PlanState): number {
  return Math.max(0, state.paidInPence - state.valueDrawnPence);
}
