import { createAdminClient } from "@/lib/supabase/admin";
import { stripe, platformFeePence } from "@/lib/stripe";
import { effectiveFeePercent } from "@/lib/tenant-plans";

// A quote is marked approved before its deposit is paid, so a customer who left
// Stripe's page needs a way back to it. Callers check who is asking first.

export type UnpaidDeposit = {
  quoteId: string;
  kind: "job" | "standalone";
  pct: number | null;
  amount: number;
  sessionId: string | null;
  registration: string | null;
  org: {
    slug: string;
    name: string;
    phone: string | null;
    stripe_account_id: string;
    tenant_plan: string | null;
    tenant_subscription_status: string | null;
    tenant_current_period_end: string | null;
    tenant_trial_end: string | null;
  };
};

/** The deposit still to pay on an approved quote. Null when there is nothing to pay, or paying can't help any more. */
export async function unpaidDeposit(quoteId: string): Promise<UnpaidDeposit | null> {
  const { data } = await createAdminClient()
    .from("quotes")
    .select(
      "id, quote_type, status, deposit_required, deposit_pct, deposit_amount, deposit_paid_at, stripe_checkout_session_id, vehicle:vehicles(registration), job:jobs(status, vehicle:vehicles(registration)), location:locations(organization:organizations!organization_id(slug, name, phone, stripe_account_id, stripe_charges_enabled, tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end))",
    )
    .eq("id", quoteId)
    .maybeSingle();
  const q = data as unknown as {
    id: string;
    quote_type: "job" | "standalone";
    status: string;
    deposit_required: boolean | null;
    deposit_pct: number | null;
    deposit_amount: number | null;
    deposit_paid_at: string | null;
    stripe_checkout_session_id: string | null;
    vehicle: { registration: string | null } | null;
    job: { status: string; vehicle: { registration: string | null } | null } | null;
    location: { organization: (UnpaidDeposit["org"] & { stripe_charges_enabled: boolean | null }) | null } | null;
  } | null;
  const org = q?.location?.organization;
  if (!q || !org?.stripe_account_id || !org.stripe_charges_enabled) return null;
  if (q.status !== "approved" || !q.deposit_required || q.deposit_paid_at || !(Number(q.deposit_amount) > 0)) return null;
  // The approved lines can only be added to a job that is still open.
  if (q.quote_type === "job" && q.job?.status !== "open") return null;

  return {
    quoteId: q.id,
    kind: q.quote_type,
    pct: q.deposit_pct,
    amount: Number(q.deposit_amount),
    sessionId: q.stripe_checkout_session_id,
    registration: q.vehicle?.registration ?? q.job?.vehicle?.registration ?? null,
    org,
  };
}

/** Stripe's page for the deposit: the one already open, or a new one. "paid" when Stripe has the money and we're about to hear. */
export async function depositCheckout(
  deposit: UnpaidDeposit,
  urls: { success: string; cancel: string },
): Promise<string | "paid"> {
  const account = { stripeAccount: deposit.org.stripe_account_id };
  if (deposit.sessionId) {
    const earlier = await stripe.checkout.sessions.retrieve(deposit.sessionId, {}, account);
    if (earlier.payment_status === "paid") return "paid";
    if (earlier.status === "open" && earlier.url) return earlier.url;
  }

  const pence = Math.round(deposit.amount * 100);
  // The webhook finds the quote by these names.
  const metadata: Record<string, string> = deposit.kind === "job" ? { quote_id: deposit.quoteId } : { standalone_quote_id: deposit.quoteId };
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "gbp",
            unit_amount: pence,
            product_data: {
              name: `${deposit.pct ? `${deposit.pct}% deposit` : "Deposit"} · ${deposit.org.name}`,
              description: `Quote acceptance for ${deposit.registration ?? "your vehicle"}`,
            },
          },
        },
      ],
      payment_intent_data: {
        application_fee_amount: platformFeePence(pence, effectiveFeePercent(deposit.org)),
        metadata,
      },
      metadata,
      success_url: urls.success,
      cancel_url: urls.cancel,
    },
    account,
  );
  if (!session.url) throw new Error("Stripe did not return a checkout URL");
  await createAdminClient().from("quotes").update({ stripe_checkout_session_id: session.id }).eq("id", deposit.quoteId);
  return session.url;
}
