import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe, platformFeePence, tenantOrigin } from "@/lib/stripe";
import { effectiveFeePercent } from "@/lib/tenant-plans";
import { garageLabel } from "@/lib/garage-identity";
import { checkoutLines } from "@/lib/visits";
import { inspectionToPay } from "@/lib/booking-pay";
import { buyerTerms } from "@/lib/pre-purchase";

// Recover an abandoned booking payment: /book/{id}/pay re-opens the Stripe
// Checkout for a payment_pending booking. The original session is reused
// while it's still open; otherwise a fresh one is created for the SAME
// amount (read back from the original session, so plan-coverage discounts
// applied at booking time are preserved). Linked from the payment-cancelled
// page — without this, a customer who closed the Stripe tab was stranded
// with a payment_pending booking and no way back.
//
// Also the payment link in the confirmation of an inspection booked without
// paying (staff booked it, or its call-out fee was set later). That amount
// comes from inspectionToPay, and the booking stands whether it's paid or not.

type Row = {
  id: string;
  status: string;
  paid_at: string | null;
  buyer_agreed_at: string | null;
  scheduled_at: string;
  stripe_checkout_session_id: string | null;
  type: string;
  visit_postcode: string | null;
  visit_fee: number | null;
  customer: { email: string | null; full_name: string | null } | null;
  vehicle: { registration: string | null } | null;
  service: { name: string } | null;
  location: {
    name: string;
    address: string | null;
    organization: {
      slug: string;
      name: string;
      stripe_account_id: string | null;
      stripe_charges_enabled: boolean | null;
      tenant_plan: string | null;
      tenant_subscription_status: string | null;
      tenant_current_period_end: string | null;
      tenant_trial_end: string | null;
    } | null;
  } | null;
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const admin = createAdminClient();

  const { data } = await admin
    .from("bookings")
    .select(
      "id, status, paid_at, buyer_agreed_at, scheduled_at, stripe_checkout_session_id, type, visit_postcode, visit_fee, customer:customers(email, full_name), vehicle:vehicles(registration), service:services(name), location:locations(name, address, organization:organizations!organization_id(slug, name, stripe_account_id, stripe_charges_enabled, tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end))",
    )
    .eq("id", id)
    .maybeSingle();

  const booking = data as unknown as Row | null;
  const org = booking?.location?.organization ?? null;
  const fallback = org ? `${tenantOrigin(org.slug)}/book` : "/";

  if (!booking || !org || !org.stripe_account_id || !org.stripe_charges_enabled) {
    return NextResponse.redirect(fallback, 303);
  }
  const paidPage = `${tenantOrigin(org.slug)}/book/${booking.id}/paid`;
  if (booking.status === "scheduled" && booking.paid_at) return NextResponse.redirect(paidPage, 303);

  const toPay = await inspectionToPay(admin, booking.id);
  if (!toPay && (booking.status !== "payment_pending" || !booking.stripe_checkout_session_id)) {
    return NextResponse.redirect(fallback, 303);
  }

  try {
    const stripeAccount = { stripeAccount: org.stripe_account_id };
    const saved = booking.stripe_checkout_session_id
      ? await stripe.checkout.sessions.retrieve(booking.stripe_checkout_session_id, {}, stripeAccount)
      : null;
    // A "setup" session only saved a card for the no-show fee.
    const existing = saved?.mode === "payment" ? saved : null;

    // Still open (sessions live 24h) → straight back in.
    if (existing?.status === "open" && existing.url) {
      return NextResponse.redirect(existing.url, 303);
    }
    // Paid meanwhile (webhook race) → nothing to pay.
    if (existing?.payment_status === "paid") return NextResponse.redirect(paidPage, 303);

    const amountPence = toPay?.pence ?? existing?.amount_total ?? 0;
    if (amountPence <= 0) return NextResponse.redirect(fallback, 303);

    const where = garageLabel({
      orgName: org.name,
      locationName: booking.location!.name,
      address: booking.location!.address,
    });
    const dateStr = new Date(booking.scheduled_at).toLocaleString("en-GB", {
      timeZone: "Europe/London",
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    });
    const reg = booking.vehicle?.registration ?? null;
    const serviceName =
      booking.service?.name ?? (booking.type === "mot" ? "MOT" : booking.type);

    const callOutPence = Math.min(amountPence, Math.round(Number(booking.visit_fee ?? 0) * 100));

    // Staff booked it, so the buyer hasn't seen the terms yet. Paying accepts them.
    const terms = toPay && !booking.buyer_agreed_at ? buyerTerms(!!booking.visit_postcode) : null;

    // On both: either of the two events Stripe sends can record the payment.
    const metadata = { booking_id: booking.id, ...(terms ? { buyer_agreed: "1" } : {}) };

    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        customer_email: booking.customer?.email ?? undefined,
        line_items: checkoutLines(
          {
            name: `${serviceName} — ${where}`,
            description: `Appointment on ${dateStr}${reg ? ` for ${reg}` : ""}`,
            pence: amountPence - callOutPence,
          },
          booking.visit_postcode ? { postcode: booking.visit_postcode, pence: callOutPence } : null,
        ),
        payment_intent_data: {
          application_fee_amount: platformFeePence(amountPence, effectiveFeePercent(org)),
          metadata,
          receipt_email: booking.customer?.email ?? undefined,
        },
        metadata,
        ...(terms
          ? { custom_text: { submit: { message: `By paying, you agree to this: ${terms.sellerAgreed} ${terms.goAhead}` } } }
          : {}),
        success_url: `${paidPage}?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${tenantOrigin(org.slug)}/book/${booking.id}/cancelled`,
      },
      stripeAccount,
    );

    if (!session.url) return NextResponse.redirect(fallback, 303);
    await admin
      .from("bookings")
      .update({ stripe_checkout_session_id: session.id })
      .eq("id", booking.id);
    return NextResponse.redirect(session.url, 303);
  } catch (err) {
    console.error("[book/pay] checkout re-open failed", err);
    return NextResponse.redirect(fallback, 303);
  }
}
