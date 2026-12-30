import { after, NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { generateInvoiceForPaidBooking } from "@/lib/booking-invoice";
import { recordBookingPayment } from "@/lib/booking-refund";
import { tellCustomer, tellGarage } from "@/lib/booking-messages";
import { pushCreditNoteToAccounting, pushPaymentToAccounting, pushPayoutToAccounting } from "@/lib/accounting/sync";
import { applyQuoteDeposit } from "@/lib/quote-deposit";
import { applyStandaloneQuoteDeposit } from "@/lib/quote-apply";
import { recordRefundCreditNote, recomputeInvoiceRefundStatus } from "@/lib/credit-notes";
import { recordSubscriptionFromStripe } from "@/lib/service-plans";
import { recordTenantSubscription } from "@/lib/tenant-plans";
import { recordAiTopup, refundAiTopup } from "@/lib/ai-topups";
import { sendPlanChangeNotice } from "@/lib/plan-notices";
import { sendTenantSubscriptionReceipt, sendServicePlanReceipt } from "@/lib/subscription-receipts";
import { recordWebhookDelivery } from "@/lib/platform/webhooks";
import { decidePlanFunding } from "@/lib/plan-funding";
import { applyAccountPayment } from "@/lib/account-payments";
import { logAudit } from "@/lib/audit";
import { recordInvoicePayment } from "@/lib/invoice-payment";
import { paymentIsBound, type PaymentTargetKind } from "@/lib/stripe-payment-binding";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A run that hasn't finished after this long died part-way (past any function
// time limit), so the next delivery takes it over.
const STALE_CLAIM_MS = 5 * 60 * 1000;

/** Stop on a failed read or write, so the event is released and Stripe sends it again. */
function must<R extends { error: { message: string } | null }>(what: string, result: R): R {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result;
}

/** Garages' accounts and our own account are two Stripe endpoints, each signing with its own secret. */
function verifiedEvent(body: string, sig: string, connectSecret: string): Stripe.Event {
  const platformSecret = process.env.STRIPE_PLATFORM_WEBHOOK_SECRET;
  try {
    return stripe.webhooks.constructEvent(body, sig, connectSecret);
  } catch (err) {
    if (!platformSecret) throw err;
    return stripe.webhooks.constructEvent(body, sig, platformSecret);
  }
}

// Stripe Connect + invoice pay webhook handler. Verifies the signature
// against STRIPE_WEBHOOK_SECRET (garages' accounts) or
// STRIPE_PLATFORM_WEBHOOK_SECRET (our own account), then routes the event:
//
// - account.updated → keep our charges/payouts/details flags in sync
// - checkout.session.completed → mark the invoice paid (Checkout success)
// - payment_intent.succeeded → fallback for non-Checkout flows + the
//   destination charge of a Checkout session
// - charge.refunded → flip invoice back to "sent" if a refund happens
export async function POST(request: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[stripe-webhook] STRIPE_WEBHOOK_SECRET not configured");
    return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 });
  }

  const sig = request.headers.get("stripe-signature");
  if (!sig) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  const body = await request.text();
  let event: Stripe.Event;
  try {
    event = verifiedEvent(body, sig, secret);
  } catch (err) {
    console.error("[stripe-webhook] signature verification failed", {
      message: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  // Stripe sends a live Connect endpoint the connected accounts' TEST events
  // too (docs.stripe.com/connect/webhooks). No money moved in those, so with a
  // live key they must never settle an invoice or count as a failed delivery.
  if (!event.livemode && /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY ?? "")) {
    console.log("[stripe-webhook] test-mode event ignored", { type: event.type, id: event.id });
    return NextResponse.json({ received: true, ignored: "test-mode" });
  }

  const admin = createAdminClient();
  console.log("[stripe-webhook] event", { type: event.type, id: event.id });

  // Idempotency: claim this event id before any work. Stripe delivers events
  // at-least-once (retries + occasional duplicates), so a repeat delivery hits
  // the PK conflict and is acknowledged without re-running side effects that
  // aren't themselves idempotent (Xero payment/payout pushes, booking-invoice
  // generation + email).
  const { error: claimErr } = await admin
    .from("stripe_webhook_events")
    .insert({ id: event.id, type: event.type });
  if (claimErr) {
    if (claimErr.code === "23505") {
      const { data: claim } = await admin
        .from("stripe_webhook_events")
        .select("processed_at")
        .eq("id", event.id)
        .maybeSingle();
      if (claim?.processed_at) {
        console.log("[stripe-webhook] duplicate event ignored", { id: event.id, type: event.type });
        return NextResponse.json({ received: true, duplicate: true });
      }
      // Not finished: either still running, or the server stopped part-way.
      const { data: takenOver } = await admin
        .from("stripe_webhook_events")
        .update({ received_at: new Date().toISOString() })
        .eq("id", event.id)
        .is("processed_at", null)
        .lt("received_at", new Date(Date.now() - STALE_CLAIM_MS).toISOString())
        .select("id");
      if (!takenOver?.length) {
        // Not a 200, or Stripe would never send it again if that run dies.
        return NextResponse.json({ error: "already being processed" }, { status: 409 });
      }
      console.warn("[stripe-webhook] resuming an unfinished event", { id: event.id, type: event.type });
    } else {
      // Fail open on any other claim error so a transient table issue doesn't
      // drop a real payment event — the handlers below are mostly idempotent.
      console.error("[stripe-webhook] idempotency claim failed (continuing)", {
        id: event.id,
        error: claimErr.message,
      });
    }
  }

  const startedAt = Date.now();
  try {
    await handleStripeEvent(admin, event);
  } catch (err) {
    // Processing threw — release the claim so Stripe's retry reprocesses it.
    console.error("[stripe-webhook] processing failed; releasing claim for retry", {
      id: event.id,
      error: err instanceof Error ? err.message : String(err),
    });
    await admin.from("stripe_webhook_events").delete().eq("id", event.id);
    await recordWebhookDelivery(admin, {
      provider: "stripe",
      eventType: event.type,
      ok: false,
      statusCode: 500,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }

  await admin
    .from("stripe_webhook_events")
    .update({ processed_at: new Date().toISOString() })
    .eq("id", event.id);

  await recordWebhookDelivery(admin, {
    provider: "stripe",
    eventType: event.type,
    ok: true,
    statusCode: 200,
    latencyMs: Date.now() - startedAt,
  });

  return NextResponse.json({ received: true });
}

// Routes a verified, de-duplicated Stripe event to its side effects. Throwing
// here releases the idempotency claim (see POST) so Stripe's retry reprocesses.
async function handleStripeEvent(
  admin: ReturnType<typeof createAdminClient>,
  event: Stripe.Event,
) {
  // Every payment applied below must come from the connected account of the
  // garage that owns the record its metadata names (AI Scan alert #47; see
  // stripe-payment-binding.ts).
  const bound = (kind: PaymentTargetKind, id: string, paidPence: number | null | undefined) =>
    paymentIsBound(admin, {
      eventId: event.id,
      eventType: event.type,
      eventAccount: event.account,
      kind,
      id,
      paidPence,
    });

  switch (event.type) {
    case "account.updated": {
      const account = event.data.object as Stripe.Account;
      const { count } = must("account flags", await admin
        .from("organizations")
        .update(
          {
            stripe_charges_enabled: !!account.charges_enabled,
            stripe_payouts_enabled: !!account.payouts_enabled,
            stripe_details_submitted: !!account.details_submitted,
          },
          { count: "exact" },
        )
        .eq("stripe_account_id", account.id));
      console.log("[stripe-webhook] account.updated", {
        accountId: account.id,
        rowsUpdated: count,
      });
      break;
    }

    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;

      // Tenant (SaaS) subscriptions live on the PLATFORM account — no
      // event.account, retrieve without a connected-account option.
      if (session.metadata?.kind === "tenant_billing" && session.subscription) {
        if (event.account) {
          // Platform-account flow; a connected account cannot set a tier.
          console.error("[stripe-webhook] tenant_billing event from a connected account ignored", {
            eventId: event.id,
            account: event.account,
          });
          break;
        }
        const subId =
          typeof session.subscription === "string" ? session.subscription : session.subscription.id;
        const sub = await stripe.subscriptions.retrieve(subId);
        must("tenant subscription", await recordTenantSubscription(admin, sub));
        // Billing receipt only — getting-started onboarding is the signup
        // welcome email (sendOrgWelcomeEmail), sent once at org creation.
        await sendTenantSubscriptionReceipt(sub);
        console.log("[stripe-webhook] tenant subscription recorded", { subId });
        break;
      }

      // Prepaid AI top-ups, also on the PLATFORM account.
      if (session.metadata?.kind === "ai_topup") {
        if (event.account) {
          console.error("[stripe-webhook] ai_topup event from a connected account ignored", {
            eventId: event.id,
            account: event.account,
          });
          break;
        }
        await recordAiTopup(admin, session);
        break;
      }

      // Service-plan subscriptions: created on the connected account, so the
      // event carries event.account. Retrieve the subscription and record it.
      if (session.metadata?.kind === "service_plan" && session.subscription) {
        const subId =
          typeof session.subscription === "string" ? session.subscription : session.subscription.id;
        if (event.account) {
          const sub = await stripe.subscriptions.retrieve(subId, undefined, {
            stripeAccount: event.account,
          });
          const planLocationId = sub.metadata?.location_id;
          if (!planLocationId || !(await bound("location", planLocationId, null))) break;
          if ((await recordSubscriptionFromStripe(admin, sub)).retry) throw new Error("service plan subscription not saved");
          await sendServicePlanReceipt(admin, sub);

          // Mark the originating staff invite (if any) as redeemed.
          const inviteId = session.metadata?.plan_invite_id;
          if (inviteId) {
            await admin
              .from("plan_invites")
              .update({ status: "subscribed", subscribed_at: new Date().toISOString() })
              .eq("id", inviteId);
          }
          console.log("[stripe-webhook] service_plan subscription recorded", { subId, inviteId });
        } else {
          console.error("[stripe-webhook] service_plan checkout missing event.account", { subId });
        }
        break;
      }

      // No-show card-on-file: setup-mode session, nothing was paid. Resolve
      // the SetupIntent on the connected account and stamp the booking with
      // the saved payment method + customer for a later off-session charge.
      if (session.metadata?.kind === "no_show_card" && session.mode === "setup") {
        const cardBookingId = session.metadata?.booking_id;
        const setupIntentId =
          typeof session.setup_intent === "string" ? session.setup_intent : session.setup_intent?.id;
        if (cardBookingId && setupIntentId && (await bound("booking", cardBookingId, null))) {
          const setupIntent = await stripe.setupIntents.retrieve(setupIntentId, undefined, {
            stripeAccount: event.account,
          });
          const paymentMethodId =
            typeof setupIntent.payment_method === "string"
              ? setupIntent.payment_method
              : setupIntent.payment_method?.id ?? null;
          const customerId =
            typeof session.customer === "string" ? session.customer : session.customer?.id ?? null;
          if (paymentMethodId && customerId) {
            must("no-show card", await admin
              .from("bookings")
              .update({
                stripe_customer_id: customerId,
                stripe_setup_intent_id: setupIntentId,
                card_payment_method_id: paymentMethodId,
                card_on_file_at: new Date().toISOString(),
              })
              .eq("id", cardBookingId));
            console.log("[stripe-webhook] no_show_card saved", { bookingId: cardBookingId });
          }
        }
        break;
      }

      // Account balance payments (#504 follow-up): one card payment covering
      // the customer's open invoices. Recorded through the same applier the
      // staff form uses, so allocation and `paid` semantics are identical.
      if (session.metadata?.kind === "account_balance") {
        if (session.payment_status !== "paid") break;
        const custId = session.metadata.customer_id;
        const orgId = session.metadata.organization_id;
        const locId = session.metadata.location_id;
        const amount = (session.amount_total ?? 0) / 100;
        if (!custId || !orgId || !locId || amount <= 0) {
          console.error("[stripe-webhook] account_balance missing metadata", { id: session.id });
          break;
        }
        if (!(await bound("organization", orgId, null))) break;
        // The customer and branch must belong to that organisation too
        // (AI Scan alert #62). Only the org was bound to the paying Stripe
        // account, so a tenant could put another garage's customer_id in the
        // metadata of a session on their own account and settle that garage's
        // invoices with money paid to themselves.
        const [custRes, locRes] = await Promise.all([
          admin.from("customers").select("id").eq("id", custId).eq("organization_id", orgId).maybeSingle(),
          admin.from("locations").select("id").eq("id", locId).eq("organization_id", orgId).maybeSingle(),
        ]);
        if (!must("customer", custRes).data || !must("branch", locRes).data) {
          console.error("[stripe-webhook] account_balance not applied: customer or branch outside the organisation", {
            id: session.id,
          });
          break;
        }
        // Idempotency: Stripe retries webhooks — the session id in the
        // reference is the dedupe key.
        const reference = `Stripe ${session.id}`;
        const { data: dupe } = must("earlier payment", await admin
          .from("payments")
          .select("id")
          .eq("customer_id", custId)
          .eq("reference", reference)
          .maybeSingle());
        if (dupe) break;

        const applied = await applyAccountPayment(admin, {
          organizationId: orgId,
          customerId: custId,
          locationId: locId,
          amount,
          method: "card",
          reference,
        });
        if ("error" in applied) throw new Error(`account payment: ${applied.error}`);
        await logAudit({
          organizationId: orgId,
          action: "payment.recorded",
          entityType: "payment",
          entityId: applied.paymentId,
          metadata: {
            customer_id: custId,
            amount,
            method: "card",
            source: "stripe_balance_checkout",
            allocations: applied.allocatedTo,
            unallocated: applied.unallocated,
          },
        });
        console.log("[stripe-webhook] account_balance recorded", {
          session: session.id,
          amount,
          allocations: applied.allocatedTo,
        });
        break;
      }

      const invoiceId = session.metadata?.invoice_id;
      const bookingId = session.metadata?.booking_id;
      const quoteId = session.metadata?.quote_id;
      const standaloneQuoteId = session.metadata?.standalone_quote_id;
      const paid = session.payment_status === "paid";
      if (!paid) break;
      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id ?? null;

      if (quoteId && (await bound("quote", quoteId, null))) {
        await applyQuoteDeposit({
          quoteId,
          paymentIntentId,
          checkoutSessionId: session.id,
          amountPence: session.amount_total ?? 0,
        });
      }

      if (standaloneQuoteId && (await bound("quote", standaloneQuoteId, null))) {
        await applyStandaloneQuoteDeposit({
          quoteId: standaloneQuoteId,
          paymentIntentId,
          checkoutSessionId: session.id,
          amountPence: session.amount_total ?? 0,
        });
      }

      if (invoiceId && (await bound("invoice", invoiceId, session.amount_total))) {
        const settled = await recordInvoicePayment(admin, invoiceId, {
          paymentIntentId,
          pence: session.amount_total ?? null,
          sessionId: session.id,
        });
        console.log("[stripe-webhook] checkout.session.completed invoice", { invoiceId, settled });

        // Push payment to the accounting provider so the invoice is
        // marked paid there too.
        if (settled) {
          try {
            await pushPaymentToAccounting({
              invoiceId,
              amountPence: session.amount_total ?? 0,
              paymentDate: new Date().toISOString(),
              reference: paymentIntentId ?? `Checkout ${session.id}`,
            });
          } catch (err) {
            console.error("[stripe-webhook] accounting payment push failed", err);
          }
        }
      }

      if (bookingId && (await bound("booking", bookingId, null))) {
        const recorded = await recordBookingPayment(admin, bookingId, {
          paid_at: new Date().toISOString(),
          paid_amount_pence: session.amount_total ?? null,
          stripe_payment_intent_id: paymentIntentId,
          stripe_checkout_session_id: session.id,
          ...(session.metadata?.buyer_agreed ? { buyer_agreed_at: new Date().toISOString() } : {}),
        });
        console.log("[stripe-webhook] checkout.session.completed booking", { bookingId, recorded });

        // Booked and paid by the customer online, and not confirmed by
        // payment_intent.succeeded yet: nobody has been told.
        if (recorded === "confirmed") {
          after(tellCustomer(bookingId, "confirmed"));
          after(tellGarage(bookingId, "new"));
        }

        // Generate + email the branded paid invoice for the booking.
        if (recorded) {
          await generateInvoiceForPaidBooking({
            bookingId,
            amountPence: session.amount_total ?? 0,
            stripePaymentIntentId: paymentIntentId,
            stripeCheckoutSessionId: session.id,
          });
        }
      }
      break;
    }

    case "payment_intent.succeeded": {
      const pi = event.data.object as Stripe.PaymentIntent;
      const invoiceId = pi.metadata?.invoice_id;
      const bookingId = pi.metadata?.booking_id;
      if (invoiceId && (await bound("invoice", invoiceId, pi.amount_received ?? pi.amount))) {
        const settled = await recordInvoicePayment(admin, invoiceId, {
          paymentIntentId: pi.id,
          pence: pi.amount_received ?? pi.amount ?? null,
        });
        console.log("[stripe-webhook] payment_intent.succeeded invoice", { invoiceId, settled });

        // Same push the checkout.session.completed path does — this route
        // previously marked the invoice paid locally with no provider
        // payment, leaving the accounting package showing it unpaid.
        if (settled) {
          try {
            await pushPaymentToAccounting({
              invoiceId,
              amountPence: pi.amount_received ?? pi.amount ?? 0,
              paymentDate: new Date().toISOString(),
              reference: pi.id,
            });
          } catch (err) {
            console.error("[stripe-webhook] payment_intent accounting push failed", err);
          }
        }
      }
      // A no-show fee is charged to a booking's saved card after the fact; it
      // is not the booking's payment and must not flip it back to scheduled.
      if (
        bookingId &&
        pi.metadata?.kind !== "no_show_fee" &&
        (await bound("booking", bookingId, null))
      ) {
        const { data: confirmed } = must("booking paid", await admin
          .from("bookings")
          .update({
            status: "scheduled",
            paid_at: new Date().toISOString(),
            paid_amount_pence: pi.amount_received ?? pi.amount ?? null,
            stripe_payment_intent_id: pi.id,
            ...(pi.metadata?.buyer_agreed ? { buyer_agreed_at: new Date().toISOString() } : {}),
          })
          .eq("id", bookingId)
          .eq("status", "payment_pending")
          .is("paid_at", null)
          .select("id"));
        console.log("[stripe-webhook] payment_intent.succeeded booking", {
          bookingId,
          rowsUpdated: confirmed?.length ?? 0,
        });
        // Often arrives before checkout.session.completed: whichever of the two
        // confirms the booking sends the messages.
        if (confirmed?.length) {
          after(tellCustomer(bookingId, "confirmed"));
          after(tellGarage(bookingId, "new"));
        }
      }
      break;
    }

    case "charge.refunded": {
      const charge = event.data.object as Stripe.Charge;
      const pi = typeof charge.payment_intent === "string" ? charge.payment_intent : null;
      if (!pi) break;

      const { data: inv } = must("refunded invoice", await admin
        .from("invoices")
        .select("id, location_id, customer_id, vat_rate")
        .eq("stripe_payment_intent_id", pi)
        .maybeSingle());
      if (!inv) {
        if (!event.account && charge.refunded) await refundAiTopup(admin, pi);
        console.log("[stripe-webhook] charge.refunded — no matching invoice", { pi });
        break;
      }
      const invRow = inv as { id: string; location_id: string; customer_id: string | null; vat_rate: number };

      // Record each Stripe refund as a credit note (idempotent on
      // stripe_refund_id, so an in-app refund the staff action already wrote
      // isn't duplicated). Covers refunds initiated in the Stripe dashboard too.
      //
      // Stripe API 2022-11+ omits charge.refunds unless expanded — and webhook
      // payloads never expand it — so the list is usually EMPTY here. The old
      // fallback recorded the whole amount_refunded under a synthetic
      // `charge_...` id, which bypassed the per-refund idempotency and
      // double-counted every in-app refund (#443 dry run). Fetch the real
      // refund list instead; a throw here releases the claim for Stripe retry.
      let refunds = charge.refunds?.data ?? [];
      if (refunds.length === 0 && (charge.amount_refunded ?? 0) > 0) {
        const listed = await stripe.refunds.list(
          { charge: charge.id, limit: 100 },
          event.account ? { stripeAccount: event.account } : undefined,
        );
        refunds = listed.data;
        if (refunds.length === 0) {
          console.error("[stripe-webhook] charge.refunded: amount_refunded > 0 but no refunds listed", {
            charge: charge.id,
          });
        }
      }
      for (const r of refunds) {
        const { creditNoteId } = await recordRefundCreditNote(admin, {
          invoiceId: invRow.id,
          locationId: invRow.location_id,
          customerId: invRow.customer_id,
          grossPence: r.amount,
          vatRate: Number(invRow.vat_rate) || 0,
          reason: "Stripe refund",
          stripeRefundId: r.id,
          createdBy: null,
        });
        if (!creditNoteId) throw new Error(`credit note for refund ${r.id} not saved`);
        // Push to the accounting provider (idempotent) — dashboard-initiated
        // refunds previously only reached the books via the manual retry
        // button. Duplicates of in-app refunds are already stamped, so the
        // push no-ops for them.
        try {
          await pushCreditNoteToAccounting(creditNoteId);
        } catch (err) {
          console.error("[stripe-webhook] charge.refunded accounting push failed", err);
        }
      }

      must("refund status", await recomputeInvoiceRefundStatus(admin, invRow.id));
      console.log("[stripe-webhook] charge.refunded reconciled", { pi, invoiceId: invRow.id });
      break;
    }

    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      if (sub.metadata?.kind === "tenant_billing" && event.account) {
        console.error("[stripe-webhook] tenant_billing event from a connected account ignored", {
          eventId: event.id,
          account: event.account,
        });
        break;
      }
      if (sub.metadata?.kind === "tenant_billing") {
        // Tenant (SaaS) subscription on the platform account → sync the org tier.
        // Capture the prior tier first so we can email a receipt on an actual
        // plan switch (e.g. a Billing Portal upgrade Pro → Growth) — those never
        // hit checkout.session.completed.
        const tbOrgId = sub.metadata.organization_id;
        const prevTier = tbOrgId
          ? (
              await admin.from("organizations").select("tenant_plan").eq("id", tbOrgId).maybeSingle()
            ).data?.tenant_plan ?? null
          : null;
        must("tenant subscription", await recordTenantSubscription(admin, sub));
        if (tbOrgId) {
          const newTier =
            (
              await admin.from("organizations").select("tenant_plan").eq("id", tbOrgId).maybeSingle()
            ).data?.tenant_plan ?? null;
          // Only a paid↔paid switch — the initial starter→paid is already
          // receipted by checkout.session.completed.
          if (
            newTier &&
            prevTier &&
            prevTier !== "starter" &&
            newTier !== "starter" &&
            newTier !== prevTier
          ) {
            await sendTenantSubscriptionReceipt(sub);
          }
        }
      } else {
        // Service-plan lifecycle on the connected account — keep our
        // plan_subscriptions row's status / period / cancel flag in sync.
        const planLocationId = sub.metadata?.location_id;
        if (planLocationId && (await bound("location", planLocationId, null))) {
          const { data: before } = must("plan before the change", await admin
            .from("plan_subscriptions")
            .select("current_period_end")
            .eq("stripe_subscription_id", sub.id)
            .maybeSingle());
          if ((await recordSubscriptionFromStripe(admin, sub)).retry) throw new Error("service plan subscription not saved");
          await sendPlanChangeNotice(
            admin,
            sub,
            before?.current_period_end ?? null,
            event.data.previous_attributes as Partial<Stripe.Subscription> | undefined,
          );
        }
      }
      console.log("[stripe-webhook] subscription synced", {
        id: sub.id,
        status: sub.status,
        type: event.type,
        kind: sub.metadata?.kind ?? "service_plan",
      });
      break;
    }

    case "invoice.paid": {
      // Accrue a service-plan subscription's cumulative payments-in — the
      // measure for the prepayment funding gate (docs/ai-garage-policy-build-spec
      // §3.1). Ignored for tenant-billing / non-subscription invoices.
      const inv = event.data.object as Stripe.Invoice;
      const parentSub = (
        inv as unknown as { parent?: { subscription_details?: { subscription?: string | { id: string } } } }
      ).parent?.subscription_details?.subscription;
      const directSub = (inv as unknown as { subscription?: string | { id: string } | null }).subscription;
      const raw = parentSub ?? directSub ?? null;
      const subId = typeof raw === "string" ? raw : raw?.id ?? null;
      const amountPaid = inv.amount_paid ?? 0;

      // Look up the subscription row (present unless this invoice.paid raced
      // ahead of the checkout.session.completed that creates it).
      const { data: ps } = subId
        ? must("plan subscription", await admin
            .from("plan_subscriptions")
            .select("id, paid_in_pence")
            .eq("stripe_subscription_id", subId)
            .maybeSingle())
        : { data: null };

      // Service plans are created with their branch in the subscription
      // metadata, which Stripe copies onto the invoice. If it names no branch
      // of this garage, the row will never exist and a retry can't help.
      const subMetadata = inv.parent?.subscription_details?.metadata;
      let mayBeServicePlan = true;
      if (subId && !ps && event.account && subMetadata) {
        const planLocationId = subMetadata.location_id;
        mayBeServicePlan = !!planLocationId && (await bound("location", planLocationId, null));
      }

      // decidePlanFunding handles the Stripe-event-ordering race — see
      // src/lib/plan-funding.ts. A "retry" decision throws so the POST handler
      // releases the idempotency claim and Stripe redelivers.
      const decision = decidePlanFunding({
        subId,
        amountPaid,
        rowExists: !!ps,
        hasConnectedAccount: !!event.account,
        mayBeServicePlan,
        eventAgeMs: event.created ? Date.now() - event.created * 1000 : 0,
      });

      if (decision.action === "retry") {
        throw new Error(decision.reason);
      }
      if (decision.action === "accrue" && ps) {
        const row = ps as { id: string; paid_in_pence: number | null };
        must("plan funding", await admin
          .from("plan_subscriptions")
          .update({ paid_in_pence: Number(row.paid_in_pence ?? 0) + decision.amountPence })
          .eq("id", row.id));
        console.log("[stripe-webhook] plan funding accrued", { sub: subId, amountPaid: decision.amountPence });
      } else if (decision.action === "skip" && decision.reason === "grace-expired-no-row") {
        console.warn(
          "[stripe-webhook] invoice.paid: no plan_subscriptions row after grace window; dropping accrual",
          { sub: subId, amountPaid },
        );
      }
      break;
    }

    case "payout.paid": {
      // Fires on the connected account when Stripe pays the garage's
      // balance out to their real bank. We post a matching bank-side
      // transaction to their accounting provider (Xero Receive Money /
      // QuickBooks Deposit) so their accountant can reconcile.
      const payout = event.data.object as Stripe.Payout;
      const stripeAccountId = event.account;
      if (!stripeAccountId) {
        console.log("[stripe-webhook] payout.paid missing account", { id: payout.id });
        break;
      }
      const arrivalDate = new Date(payout.arrival_date * 1000)
        .toISOString()
        .split("T")[0];
      try {
        await pushPayoutToAccounting({
          stripePayoutId: payout.id,
          stripeAccountId,
          amountPence: payout.amount,
          arrivalDate,
        });
      } catch (err) {
        console.error("[stripe-webhook] payout.paid accounting push failed", err);
      }
      break;
    }
  }
}
