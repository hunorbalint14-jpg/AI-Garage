"use server";

import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logAudit } from "@/lib/audit";
import { verifyQuoteAccess, tenantQuoteUrl, type QuoteRecord } from "@/lib/quote-links";
import { stripe, platformFeePence, tenantOrigin, publicOrigin } from "@/lib/stripe";
import { effectiveFeePercent } from "@/lib/tenant-plans";
import { depositPctForTotal } from "@/lib/deposit-policy";
import { readDepositMinTotal } from "@/lib/settings-writes";
import { headers } from "next/headers";
import { getQuoteVatRate } from "@/lib/quote-service";
import { computeTotals } from "@/lib/quote-service-shared";
import { bankQuoteLines } from "@/lib/deferred-work";
import { recordQuoteAuthorisation } from "@/lib/work-auth";
// Post-authorisation steps live in a plain lib module: every export of this
// public "use server" file is callable by anyone (AI Scan alert #4).
import { applyApprovedItems, notifyQuoteDecision, whyNotAdded } from "@/lib/quote-apply";
import { sendQuoteQuestion, type AskResult } from "@/lib/quote-question";

// Requester identity for the authorisation artefact (#503): first hop of
// x-forwarded-for (Vercel) + the user agent. Best-effort.
async function requesterIdentity(): Promise<{ ip: string | null; userAgent: string | null }> {
  try {
    const h = await headers();
    const fwd = h.get("x-forwarded-for");
    return {
      ip: fwd ? fwd.split(",")[0].trim() : null,
      userAgent: h.get("user-agent"),
    };
  } catch {
    return { ip: null, userAgent: null };
  }
}

/** The deposit percent this approval takes: 0 when deposits are off or the total is under the minimum. */
async function depositPctForApproval(
  admin: ReturnType<typeof createAdminClient>,
  org: { id: string; quote_deposit_pct?: number | null } | null,
  approvedTotal: number,
): Promise<number> {
  if (!org || !(Number(org.quote_deposit_pct ?? 0) > 0)) return 0;
  return depositPctForTotal(org.quote_deposit_pct, await readDepositMinTotal(admin, org.id), approvedTotal);
}

export async function askQuoteQuestion(slug: string, token: string, question: string): Promise<AskResult> {
  const verify = await verifyQuoteAccess(slug, token, ["pending"]);
  if (!verify.ok) return { error: "This quote is no longer open. Please call the garage." };
  return sendQuoteQuestion(verify.quote.id, question);
}

// ---------------------------------------------------------------------------
// approveQuote — partial approval via selectedItemIds (empty = all).
// If org has quote_deposit_pct > 0 (and the approved total reaches its
// quote_deposit_min_total, if set), returns a Stripe Checkout URL instead of
// applying items; items are applied by the webhook on deposit success.
// ---------------------------------------------------------------------------
export type ApproveResult =
  | { error: string }
  | { success: true; depositUrl?: string };

export async function approveQuote(
  slug: string,
  token: string,
  selectedItemIds: string[] = [],
  authorise?: { signedName?: string | null },
): Promise<ApproveResult> {
  const verify = await verifyQuoteAccess(slug, token, ["pending"]);
  if (!verify.ok) {
    if (verify.reason === "wrong_status") return { error: "This quote has already been responded to." };
    if (verify.reason === "expired") return { error: "This quote has expired." };
    return { error: "Invalid link." };
  }

  // Standalone (pre-job) quotes — separate flow because there's no job yet.
  if (verify.quote.source === "standalone") {
    return approveStandaloneQuote(verify.quote, slug, token, selectedItemIds, authorise);
  }

  const admin = createAdminClient();

  // Load items + org-level deposit setting BEFORE the atomic claim so we can
  // compute the approved total and decide whether a Checkout step is needed.
  const { data: allItems } = await admin
    .from("quote_items")
    .select("id, quantity, unit_price, no_vat")
    .eq("quote_id", verify.quote.id);
  type ItemRow = { id: string; quantity: number; unit_price: number; no_vat: boolean };
  const items = (allItems ?? []) as ItemRow[];

  const validSelectedIds = selectedItemIds.filter((id) => items.some((it) => it.id === id));
  const effectiveSelected = validSelectedIds.length > 0
    ? items.filter((it) => validSelectedIds.includes(it.id))
    : items;
  if (effectiveSelected.length === 0) return { error: "Select at least one item to approve." };

  const { total: approvedTotal } = computeTotals(effectiveSelected, await getQuoteVatRate(admin, verify.quote.id));

  // Look up the org-level deposit policy + Stripe Connect details.
  // quote_deposit_pct is a v2 column; retry without it if the migration
  // hasn't run, so existing approve flow stays alive.
  const TENANT_COLS = "tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end";
  const fullLocSelect = `id, slug, organization:organizations!organization_id(id, slug, name, stripe_account_id, stripe_charges_enabled, quote_deposit_pct, ${TENANT_COLS})`;
  const v1LocSelect = `id, slug, organization:organizations!organization_id(id, slug, name, stripe_account_id, stripe_charges_enabled, ${TENANT_COLS})`;

  let locRowData: unknown = null;
  const locFirst = await admin.from("locations").select(fullLocSelect).eq("id", verify.quote.location_id).maybeSingle();
  if (locFirst.error) {
    const locSecond = await admin.from("locations").select(v1LocSelect).eq("id", verify.quote.location_id).maybeSingle();
    locRowData = locSecond.data;
  } else {
    locRowData = locFirst.data;
  }
  type LocRow = {
    id: string;
    slug: string;
    organization: {
      id: string;
      slug: string;
      name: string;
      stripe_account_id: string | null;
      stripe_charges_enabled: boolean | null;
      quote_deposit_pct?: number | null;
      tenant_plan: string | null;
      tenant_subscription_status: string | null;
      tenant_current_period_end: string | null;
      tenant_trial_end: string | null;
    } | null;
  };
  const loc = locRowData as LocRow | null;
  const org = loc?.organization ?? null;

  const depositPct = await depositPctForApproval(admin, org, approvedTotal);
  const depositRequired =
    depositPct > 0 && !!org?.stripe_account_id && !!org.stripe_charges_enabled;
  const depositAmount = depositRequired
    ? Math.round(approvedTotal * depositPct) / 100
    : 0;

  // Atomic status transition — only the row still `pending` flips, so two
  // concurrent approvals can't both apply items. Try with v2 columns first;
  // fall back to the v1 minimal update if the v2 migration hasn't run.
  const claimUpdateFull: Record<string, unknown> = {
    status: "approved",
    responded_at: new Date().toISOString(),
    approved_item_ids: validSelectedIds.length > 0 ? validSelectedIds : items.map((it) => it.id),
    deposit_required: depositRequired,
    deposit_pct: depositRequired ? depositPct : null,
    deposit_amount: depositRequired ? depositAmount : null,
  };
  const claimUpdateMinimal: Record<string, unknown> = {
    status: "approved",
    responded_at: new Date().toISOString(),
  };

  let claimed: { id: string; job_id: string; location_id: string; total: number; created_by: string | null } | null = null;
  let claimErrMsg: string | null = null;

  const claimFirst = await admin
    .from("quotes")
    .update(claimUpdateFull)
    .eq("id", verify.quote.id)
    .eq("status", "pending")
    .select("id, job_id, location_id, total, created_by")
    .maybeSingle();
  if (claimFirst.error) {
    // Retry without v2 cols.
    const claimSecond = await admin
      .from("quotes")
      .update(claimUpdateMinimal)
      .eq("id", verify.quote.id)
      .eq("status", "pending")
      .select("id, job_id, location_id, total, created_by")
      .maybeSingle();
    if (claimSecond.error) claimErrMsg = claimSecond.error.message;
    else claimed = claimSecond.data as typeof claimed;
  } else {
    claimed = claimFirst.data as typeof claimed;
  }

  if (claimErrMsg) return { error: claimErrMsg };
  if (!claimed) return { error: "This quote has already been responded to." };

  type Claimed = { id: string; job_id: string; location_id: string; total: number; created_by: string | null };
  const q = claimed as Claimed;

  // Partial approval: the unapproved lines join the deferred-work bank
  // (#498). Never blocks the approval.
  if (validSelectedIds.length > 0 && validSelectedIds.length < items.length) {
    try {
      await bankQuoteLines(admin, q.id, { excludeQuoteItemIds: validSelectedIds });
    } catch (e) {
      console.error("[deferred] bank on partial approval failed", e);
    }
  }

  // Authorisation artefact (#503): the customer just said yes — record what
  // they saw. Best-effort inside the helper; never blocks the approval.
  {
    const identity = await requesterIdentity();
    await recordQuoteAuthorisation({
      quoteId: q.id,
      locationId: q.location_id,
      jobId: q.job_id,
      approvedItemIds: validSelectedIds,
      authorisedTotal: approvedTotal,
      signedName: authorise?.signedName ?? null,
      ...identity,
    });
  }

  // Check job is still open. If not, mark approved_after_close and stop.
  const { data: jobRowData } = await admin
    .from("jobs")
    .select("id, status, customer:customers(full_name), vehicle:vehicles(registration)")
    .eq("id", q.job_id)
    .maybeSingle();
  type JobRow = {
    id: string;
    status: string;
    customer: { full_name: string | null } | null;
    vehicle: { registration: string | null } | null;
  };
  const jobRow = jobRowData as JobRow | null;

  if (!jobRow || jobRow.status !== "open") {
    await admin
      .from("quotes")
      .update({ status: "approved_after_close" })
      .eq("id", q.id);

    await logAudit({
      organizationId: org?.id ?? null,
      action: "quote.approve",
      entityType: "job_quote",
      entityId: q.id,
      metadata: { job_id: q.job_id, total: approvedTotal, after_close: true, partial: validSelectedIds.length > 0 },
    });

    after(
      notifyQuoteDecision({
        quoteId: q.id,
        jobId: q.job_id,
        locationId: q.location_id,
        organizationId: org?.id ?? null,
        decision: "approved",
        total: approvedTotal,
        vehicleReg: jobRow?.vehicle?.registration ?? null,
        customerName: jobRow?.customer?.full_name ?? null,
        createdBy: q.created_by,
        notAdded: whyNotAdded({ jobOpen: false }),
      }),
    );

    return { success: true };
  }

  // Deposit path — create a Stripe Checkout session on the org's Connect
  // account. Items are applied by the webhook on payment success.
  if (depositRequired && depositAmount > 0 && org && loc) {
    const customerName = jobRow.customer?.full_name ?? "Customer";
    const reg = jobRow.vehicle?.registration ?? "vehicle";
    const amountPence = Math.round(depositAmount * 100);

    try {
      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: "gbp",
                unit_amount: amountPence,
                product_data: {
                  name: `${depositPct}% deposit · ${org.name}`,
                  description: `Additional work on ${reg} (${customerName})`,
                },
              },
            },
          ],
          payment_intent_data: {
            application_fee_amount: platformFeePence(amountPence, effectiveFeePercent(org)),
            metadata: { quote_id: q.id },
          },
          metadata: { quote_id: q.id },
          success_url: `${publicOrigin()}/quote/${slug}/deposit-success?t=${token}`,
          cancel_url: tenantQuoteUrl(org!.slug, slug, token),
        },
        { stripeAccount: org.stripe_account_id! },
      );

      await admin
        .from("quotes")
        .update({ stripe_checkout_session_id: session.id })
        .eq("id", q.id);

      await logAudit({
        organizationId: org.id,
        action: "quote.approve",
        entityType: "job_quote",
        entityId: q.id,
        metadata: { job_id: q.job_id, total: approvedTotal, deposit_pending: true, deposit_pct: depositPct, partial: validSelectedIds.length > 0 },
      });

      if (!session.url) return { error: "Stripe did not return a checkout URL." };
      // Use the existing tenantOrigin to keep the customer on a tenant subdomain
      // throughout — Stripe's hosted page already lives on stripe.com.
      void tenantOrigin; // keep import marked as used
      return { success: true, depositUrl: session.url };
    } catch (err) {
      console.error("[quote] checkout create failed", err);
      // Don't strand a quote in approved-without-deposit limbo — flip it back
      // to pending so the customer can retry.
      await admin
        .from("quotes")
        .update({ status: "pending", responded_at: null, deposit_required: false, deposit_pct: null, deposit_amount: null })
        .eq("id", q.id);
      return { error: "Couldn't start the deposit payment. Please try again or contact the garage." };
    }
  }

  // No deposit — apply items now.
  const applied = await applyApprovedItems(q.id);

  await logAudit({
    organizationId: org?.id ?? null,
    action: "quote.approve",
    entityType: "job_quote",
    entityId: q.id,
    metadata: { job_id: q.job_id, total: approvedTotal, items_added: applied.appliedIds.length, ...(applied.failed && { items_failed: true }), partial: validSelectedIds.length > 0 },
  });

  after(
    notifyQuoteDecision({
      quoteId: q.id,
      jobId: q.job_id,
      locationId: q.location_id,
      organizationId: org?.id ?? null,
      decision: "approved",
      total: approvedTotal,
      vehicleReg: jobRow.vehicle?.registration ?? null,
      customerName: jobRow.customer?.full_name ?? null,
      createdBy: q.created_by,
      notAdded: whyNotAdded(applied),
    }),
  );

  return { success: true };
}

// ---------------------------------------------------------------------------
// declineQuote — unchanged from v1, plus in-app notification.
// ---------------------------------------------------------------------------
export type DeclineResult = { error: string } | { success: true };

export async function declineQuote(
  slug: string,
  token: string,
  reason: string | null,
): Promise<DeclineResult> {
  const verify = await verifyQuoteAccess(slug, token, ["pending"]);
  if (!verify.ok) {
    if (verify.reason === "wrong_status") return { error: "This quote has already been responded to." };
    if (verify.reason === "expired") return { error: "This quote has expired." };
    return { error: "Invalid link." };
  }

  if (verify.quote.source === "standalone") {
    return declineStandaloneQuote(verify.quote, reason);
  }

  const admin = createAdminClient();
  const cleanReason = reason?.trim().slice(0, 1000) || null;

  const { data: claimed, error: claimErr } = await admin
    .from("quotes")
    .update({
      status: "declined",
      responded_at: new Date().toISOString(),
      decline_reason: cleanReason,
    })
    .eq("id", verify.quote.id)
    .eq("status", "pending")
    .select("id, job_id, location_id, total, created_by")
    .maybeSingle();
  if (claimErr) return { error: claimErr.message };
  if (!claimed) return { error: "This quote has already been responded to." };

  type Claimed = { id: string; job_id: string; location_id: string; total: number; created_by: string | null };
  const q = claimed as Claimed;

  // Every declined line joins the deferred-work bank (#498).
  try {
    await bankQuoteLines(admin, q.id);
  } catch (e) {
    console.error("[deferred] bank on decline failed", e);
  }

  const { data: jobRowData } = await admin
    .from("jobs")
    .select("customer:customers(full_name), vehicle:vehicles(registration), location:locations(organization_id)")
    .eq("id", q.job_id)
    .maybeSingle();
  type JobRow = {
    customer: { full_name: string | null } | null;
    vehicle: { registration: string | null } | null;
    location: { organization_id: string | null } | null;
  };
  const jobRow = jobRowData as JobRow | null;

  await logAudit({
    organizationId: jobRow?.location?.organization_id ?? null,
    action: "quote.decline",
    entityType: "job_quote",
    entityId: q.id,
    metadata: { job_id: q.job_id, total: q.total, reason: cleanReason },
  });

  after(
    notifyQuoteDecision({
      quoteId: q.id,
      jobId: q.job_id,
      locationId: q.location_id,
      organizationId: jobRow?.location?.organization_id ?? null,
      decision: "declined",
      declineReason: cleanReason,
      total: q.total,
      vehicleReg: jobRow?.vehicle?.registration ?? null,
      customerName: jobRow?.customer?.full_name ?? null,
      createdBy: q.created_by,
    }),
  );

  return { success: true };
}

// ---------------------------------------------------------------------------
// declineAndRebook — customer declines now but wants the same scope as a
// separate appointment. Returns the booking widget URL with ?quote=&t= so
// the widget can prefill the scope and store from_quote_id on the booking.
// ---------------------------------------------------------------------------
export type RebookResult = { error: string } | { success: true; rebookUrl: string };

export async function declineAndRebook(slug: string, token: string): Promise<RebookResult> {
  const verify = await verifyQuoteAccess(slug, token, ["pending"]);
  if (!verify.ok) {
    if (verify.reason === "wrong_status") return { error: "This quote has already been responded to." };
    if (verify.reason === "expired") return { error: "This quote has expired." };
    return { error: "Invalid link." };
  }
  // Both quote types can decline-and-rebook — the booking widget prefills from
  // the quote's customer/vehicle (standalone carries them directly, DVI via the
  // job) and stamps from_quote_id on the new booking.
  const admin = createAdminClient();

  const { data: claimed, error: claimErr } = await admin
    .from("quotes")
    .update({ status: "rebooked", responded_at: new Date().toISOString() })
    .eq("id", verify.quote.id)
    .eq("status", "pending")
    .select("id, job_id, location_id, total, created_by")
    .maybeSingle();
  if (claimErr) return { error: claimErr.message };
  if (!claimed) return { error: "This quote has already been responded to." };

  type Claimed = { id: string; job_id: string; location_id: string; total: number; created_by: string | null };
  const q = claimed as Claimed;

  const { data: locRow } = await admin
    .from("locations")
    .select("slug, organization:organizations!organization_id(id, slug)")
    .eq("id", q.location_id)
    .maybeSingle();
  type LocRow = { slug: string; organization: { id: string; slug: string } | null };
  const loc = locRow as LocRow | null;
  if (!loc) return { error: "Garage not found." };

  const rootDomain = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "ai-garage.co.uk";
  const isLocal = rootDomain.includes("localtest") || rootDomain.includes("localhost");
  const proto = isLocal ? "http" : "https";
  const rebookUrl = `${proto}://${loc.organization?.slug ?? loc.slug}.${rootDomain}/book?quote=${slug}&t=${encodeURIComponent(token)}`;

  await logAudit({
    organizationId: loc.organization?.id ?? null,
    action: "quote.rebook",
    entityType: "job_quote",
    entityId: q.id,
    metadata: { job_id: q.job_id, total: q.total },
  });

  // Note: the staff notification with the new booking_id is fired by
  // submitWidgetBooking() when the customer actually completes the new
  // booking — fire-and-forget here would be premature.

  return { success: true, rebookUrl };
}

// ---------------------------------------------------------------------------
// Standalone quote handlers — separate because there's no parent job.
// ---------------------------------------------------------------------------

async function approveStandaloneQuote(
  verifyQuote: QuoteRecord,
  slug: string,
  token: string,
  selectedItemIds: string[],
  authorise?: { signedName?: string | null },
): Promise<ApproveResult> {
  const admin = createAdminClient();

  const { data: allItems } = await admin
    .from("quote_items")
    .select("id, quantity, unit_price, no_vat")
    .eq("quote_id", verifyQuote.id);
  type ItemRow = { id: string; quantity: number; unit_price: number; no_vat: boolean };
  const items = (allItems ?? []) as ItemRow[];

  const validSelectedIds = selectedItemIds.filter((id) => items.some((it) => it.id === id));
  const effectiveSelected = validSelectedIds.length > 0
    ? items.filter((it) => validSelectedIds.includes(it.id))
    : items;
  if (effectiveSelected.length === 0) return { error: "Select at least one item to approve." };

  const { total: approvedTotal } = computeTotals(effectiveSelected, await getQuoteVatRate(admin, verifyQuote.id));

  // Org-level deposit policy + Stripe Connect.
  const { data: locRow } = await admin
    .from("locations")
    .select("id, slug, organization:organizations!organization_id(id, slug, name, stripe_account_id, stripe_charges_enabled, quote_deposit_pct, tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end)")
    .eq("id", verifyQuote.location_id)
    .maybeSingle();
  type LocRow = {
    id: string;
    slug: string;
    organization: {
      id: string;
      slug: string;
      name: string;
      stripe_account_id: string | null;
      stripe_charges_enabled: boolean | null;
      quote_deposit_pct: number | null;
      tenant_plan: string | null;
      tenant_subscription_status: string | null;
      tenant_current_period_end: string | null;
      tenant_trial_end: string | null;
    } | null;
  };
  const loc = locRow as LocRow | null;
  const org = loc?.organization ?? null;
  const depositPct = await depositPctForApproval(admin, org, approvedTotal);
  const depositRequired = depositPct > 0 && !!org?.stripe_account_id && !!org.stripe_charges_enabled;
  const depositAmount = depositRequired ? Math.round(approvedTotal * depositPct) / 100 : 0;

  // Atomic claim: pending → approved.
  const { data: claimed, error: claimErr } = await admin
    .from("quotes")
    .update({
      status: "approved",
      responded_at: new Date().toISOString(),
      approved_item_ids: validSelectedIds.length > 0 ? validSelectedIds : items.map((it) => it.id),
      deposit_required: depositRequired,
      deposit_pct: depositRequired ? depositPct : null,
      deposit_amount: depositRequired ? depositAmount : null,
    })
    .eq("id", verifyQuote.id)
    .eq("status", "pending")
    .select("id, location_id, organization_id, total, created_by, customer:customers(full_name), vehicle:vehicles(registration)")
    .maybeSingle();
  if (claimErr) return { error: claimErr.message };
  if (!claimed) return { error: "This quote has already been responded to." };

  type ClaimedRow = {
    id: string;
    location_id: string;
    organization_id: string;
    total: number;
    created_by: string | null;
    customer: { full_name: string | null } | null;
    vehicle: { registration: string | null } | null;
  };
  const q = claimed as unknown as ClaimedRow;

  // Partial approval: unapproved lines → deferred-work bank (#498).
  if (validSelectedIds.length > 0 && validSelectedIds.length < items.length) {
    try {
      await bankQuoteLines(admin, q.id, { excludeQuoteItemIds: validSelectedIds });
    } catch (e) {
      console.error("[deferred] bank on partial approval failed", e);
    }
  }

  // Authorisation artefact (#503) — standalone quotes have no job yet.
  {
    const identity = await requesterIdentity();
    await recordQuoteAuthorisation({
      quoteId: q.id,
      locationId: q.location_id,
      jobId: null,
      approvedItemIds: validSelectedIds,
      authorisedTotal: approvedTotal,
      signedName: authorise?.signedName ?? null,
      ...identity,
    });
  }

  // Deposit path — create Stripe Checkout. Items remain in the snapshot;
  // staff is notified after deposit_paid_at lands via webhook.
  if (depositRequired && depositAmount > 0 && org && loc) {
    const customerName = q.customer?.full_name ?? "Customer";
    const reg = q.vehicle?.registration ?? "vehicle";
    const amountPence = Math.round(depositAmount * 100);

    try {
      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: "gbp",
                unit_amount: amountPence,
                product_data: {
                  name: `${depositPct}% deposit · ${org.name}`,
                  description: `Quote acceptance for ${reg} (${customerName})`,
                },
              },
            },
          ],
          payment_intent_data: {
            application_fee_amount: platformFeePence(amountPence, effectiveFeePercent(org)),
            metadata: { standalone_quote_id: q.id },
          },
          metadata: { standalone_quote_id: q.id },
          success_url: `${publicOrigin()}/quote/${slug}/deposit-success?t=${token}`,
          cancel_url: tenantQuoteUrl(org!.slug, slug, token),
        },
        { stripeAccount: org.stripe_account_id! },
      );

      await admin
        .from("quotes")
        .update({ stripe_checkout_session_id: session.id })
        .eq("id", q.id);

      await logAudit({
        organizationId: org.id,
        action: "quote.approve",
        entityType: "standalone_quote",
        entityId: q.id,
        metadata: { total: approvedTotal, deposit_pending: true, deposit_pct: depositPct, partial: validSelectedIds.length > 0 },
      });

      if (!session.url) return { error: "Stripe did not return a checkout URL." };
      void tenantOrigin;
      return { success: true, depositUrl: session.url };
    } catch (err) {
      console.error("[standalone-quote] checkout create failed", err);
      await admin
        .from("quotes")
        .update({ status: "pending", responded_at: null, deposit_required: false, deposit_pct: null, deposit_amount: null })
        .eq("id", q.id);
      return { error: "Couldn't start the deposit payment. Please try again or contact the garage." };
    }
  }

  // No deposit — done. Staff will create a booking + job manually.
  await logAudit({
    organizationId: q.organization_id,
    action: "quote.approve",
    entityType: "standalone_quote",
    entityId: q.id,
    metadata: { total: approvedTotal, partial: validSelectedIds.length > 0 },
  });

  after(
    notifyQuoteDecision({
      quoteId: q.id,
      jobId: null,
      locationId: q.location_id,
      organizationId: q.organization_id,
      decision: "approved",
      total: approvedTotal,
      vehicleReg: q.vehicle?.registration ?? null,
      customerName: q.customer?.full_name ?? null,
      createdBy: q.created_by,
    }),
  );

  return { success: true };
}

async function declineStandaloneQuote(
  verifyQuote: QuoteRecord,
  reason: string | null,
): Promise<DeclineResult> {
  const admin = createAdminClient();
  const cleanReason = reason?.trim().slice(0, 1000) || null;

  const { data: claimed, error: claimErr } = await admin
    .from("quotes")
    .update({
      status: "declined",
      responded_at: new Date().toISOString(),
      decline_reason: cleanReason,
    })
    .eq("id", verifyQuote.id)
    .eq("status", "pending")
    .select("id, location_id, organization_id, total, created_by, customer:customers(full_name), vehicle:vehicles(registration)")
    .maybeSingle();
  if (claimErr) return { error: claimErr.message };
  if (!claimed) return { error: "This quote has already been responded to." };

  type ClaimedRow = {
    id: string;
    location_id: string;
    organization_id: string;
    total: number;
    created_by: string | null;
    customer: { full_name: string | null } | null;
    vehicle: { registration: string | null } | null;
  };
  const q = claimed as unknown as ClaimedRow;

  // Every declined line joins the deferred-work bank (#498).
  try {
    await bankQuoteLines(admin, q.id);
  } catch (e) {
    console.error("[deferred] bank on decline failed", e);
  }

  await logAudit({
    organizationId: q.organization_id,
    action: "quote.decline",
    entityType: "standalone_quote",
    entityId: q.id,
    metadata: { total: q.total, reason: cleanReason },
  });

  after(
    notifyQuoteDecision({
      quoteId: q.id,
      jobId: null,
      locationId: q.location_id,
      organizationId: q.organization_id,
      decision: "declined",
      declineReason: cleanReason,
      total: q.total,
      vehicleReg: q.vehicle?.registration ?? null,
      customerName: q.customer?.full_name ?? null,
      createdBy: q.created_by,
    }),
  );

  return { success: true };
}

