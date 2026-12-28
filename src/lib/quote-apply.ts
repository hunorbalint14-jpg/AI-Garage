import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { logAudit } from "@/lib/audit";
import { createStaffNotification } from "@/lib/staff-notifications";

// Server-side quote steps that must only run AFTER the caller has been
// authorised: approval through a verified quote token or the customer's own
// portal session, or a verified Stripe webhook.
//
// Deliberately NOT a "use server" module. These used to live in the public
// quote page's actions file, where every export is a server action anyone can
// POST to: applyApprovedItems could copy an unapproved quote's items into a
// job, bypassing approval and deposits, and applyStandaloneQuoteDeposit could
// mark a deposit paid with no payment (AI Scan alert #4).

// ---------------------------------------------------------------------------
// Apply approved items to the job. Used by both the immediate-approval path
// (no deposit) and the webhook (deposit-paid). Idempotent — checks that
// applied_job_item_ids is still empty before inserting. `failed` means a save
// went wrong and nothing was added, so it's safe to run again.
// ---------------------------------------------------------------------------
export async function applyApprovedItems(quoteId: string): Promise<{ appliedIds: string[]; jobOpen: boolean; failed?: true }> {
  const admin = createAdminClient();

  const { data: quote, error: quoteErr } = await admin
    .from("quotes")
    .select("id, job_id, approved_item_ids, applied_job_item_ids")
    .eq("id", quoteId)
    .maybeSingle();
  if (quoteErr) return { appliedIds: [], jobOpen: false, failed: true };
  type QuoteRow = { id: string; job_id: string; approved_item_ids: string[]; applied_job_item_ids: string[] };
  const q = quote as QuoteRow | null;
  if (!q) return { appliedIds: [], jobOpen: false };

  // Already applied (webhook replay safety).
  if (q.applied_job_item_ids && q.applied_job_item_ids.length > 0) {
    return { appliedIds: q.applied_job_item_ids, jobOpen: true };
  }

  const { data: job, error: jobErr } = await admin
    .from("jobs")
    .select("id, status")
    .eq("id", q.job_id)
    .maybeSingle();
  if (jobErr) return { appliedIds: [], jobOpen: false, failed: true };
  type JobRow = { id: string; status: string };
  const jobRow = job as JobRow | null;
  if (!jobRow || jobRow.status !== "open") return { appliedIds: [], jobOpen: false };

  let itemsQuery = admin
    .from("quote_items")
    .select("id, description, type, quantity, unit_price, product_id, labour_source, product:products(cost_price)")
    .eq("quote_id", q.id)
    .order("sort_order");
  if (q.approved_item_ids && q.approved_item_ids.length > 0) {
    itemsQuery = itemsQuery.in("id", q.approved_item_ids);
  }
  const { data: snapshot, error: snapshotErr } = await itemsQuery;
  if (snapshotErr) return { appliedIds: [], jobOpen: true, failed: true };

  type SnapshotLine = {
    description: string;
    type: string;
    quantity: number;
    unit_price: number;
    product_id: string | null;
    labour_source: string | null;
    product: { cost_price: number | null } | null;
  };
  const itemsToInsert = ((snapshot ?? []) as unknown as SnapshotLine[]).map((it) => ({
    job_id: q.job_id,
    description: it.description,
    type: it.type,
    quantity: it.quantity,
    unit_price: it.unit_price,
    product_id: it.product_id,
    labour_source: it.labour_source,
    // Quote lines are parts/labour — standard-rated (quotes carry no
    // per-line treatment; the MOT fee never rides a quote approval).
    vat_treatment: "standard",
    // Cost snapshot for the margin maths (#502) — the product's cost at
    // apply time; null stays unknown.
    unit_cost: it.product?.cost_price ?? null,
  }));

  if (itemsToInsert.length === 0) return { appliedIds: [], jobOpen: true };

  const { data: inserted, error: insertErr } = await admin
    .from("job_items")
    .insert(itemsToInsert)
    .select("id");
  if (insertErr) {
    console.error("[quote] applyApprovedItems insert failed", insertErr);
    return { appliedIds: [], jobOpen: true, failed: true };
  }
  const appliedIds = (inserted ?? []).map((r) => (r as { id: string }).id);

  const { error: stampErr } = await admin
    .from("quotes")
    .update({ applied_job_item_ids: appliedIds })
    .eq("id", q.id);
  if (stampErr) {
    // Without this record a second run would add the lines again.
    console.error("[quote] applyApprovedItems could not record the added lines", stampErr);
    await admin.from("job_items").delete().in("id", appliedIds);
    return { appliedIds: [], jobOpen: true, failed: true };
  }

  return { appliedIds, jobOpen: true };
}

// Mirrors notifyStaffOfDecision but writes the standalone_quote.* notification
// kinds + omits jobId from the URL (links the staff back to the quote detail).
export async function notifyStaffOfStandaloneDecision(args: {
  quoteId: string;
  locationId: string;
  organizationId: string;
  decision: "approved" | "declined" | "deposit_paid";
  declineReason: string | null;
  total: number;
  vehicleReg: string | null;
  customerName: string | null;
  createdBy: string | null;
}) {
  const admin = createAdminClient();
  const recipients = new Set<string>();

  if (args.createdBy) {
    const { data: actor } = await admin.auth.admin.getUserById(args.createdBy);
    if (actor?.user?.email) recipients.add(actor.user.email);
  }
  const { data: locMembers } = await admin
    .from("location_users")
    .select("user_id")
    .eq("location_id", args.locationId);
  for (const m of locMembers ?? []) {
    const { data: u } = await admin.auth.admin.getUserById((m as { user_id: string }).user_id);
    if (u?.user?.email) recipients.add(u.user.email);
  }

  const totalFmt = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(args.total);
  const who = args.customerName ?? "Customer";
  const reg = args.vehicleReg ?? "the vehicle";

  let subject: string;
  let text: string;
  let kind: "quote.approved" | "quote.declined" | "quote.deposit_paid";
  let body: string;

  switch (args.decision) {
    case "approved":
      subject = `✓ Quote approved by ${who} (${reg})`;
      text = `${who} approved the quote for ${reg} (${totalFmt}). Contact the customer to schedule the work.`;
      kind = "quote.approved";
      body = `${reg} · ${totalFmt}`;
      break;
    case "declined":
      subject = `✗ Quote declined by ${who} (${reg})`;
      text = `${who} declined the quote for ${reg} (${totalFmt}).${args.declineReason ? `\n\nReason: ${args.declineReason}` : ""}`;
      kind = "quote.declined";
      body = `${reg} · ${totalFmt}${args.declineReason ? ` · "${args.declineReason}"` : ""}`;
      break;
    case "deposit_paid":
      subject = `✓ Deposit paid by ${who} (${reg})`;
      text = `${who} paid the deposit on the quote for ${reg} (${totalFmt}). Contact them to schedule.`;
      kind = "quote.deposit_paid";
      body = `${reg} · ${totalFmt} · deposit captured`;
      break;
  }

  for (const email of recipients) {
    await sendEmail({ to: email, subject, text });
  }

  void createStaffNotification({
    userId: args.createdBy,
    locationId: args.locationId,
    organizationId: args.organizationId,
    kind,
    title: subject.replace(/^[^A-Za-z]+/, ""),
    body,
    href: `/staff/quotes/${args.quoteId}`,
    entityType: "standalone_quote",
    entityId: args.quoteId,
  });
}

// Called from the Stripe webhook when a deposit Checkout session completes
// against a standalone quote. Idempotent: deposit_paid_at gate prevents
// double-application on webhook replays. Throws if the payment isn't saved, so
// Stripe sends it again.
export async function applyStandaloneQuoteDeposit(args: {
  quoteId: string;
  paymentIntentId: string | null;
  checkoutSessionId: string;
  amountPence: number;
}): Promise<void> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("quotes")
    .select("id, location_id, organization_id, total, created_by, deposit_paid_at, customer:customers(full_name), vehicle:vehicles(registration)")
    .eq("id", args.quoteId)
    .maybeSingle();
  if (error) throw new Error(`quote lookup: ${error.message}`);
  type Row = {
    id: string;
    location_id: string;
    organization_id: string;
    total: number;
    created_by: string | null;
    deposit_paid_at: string | null;
    customer: { full_name: string | null } | null;
    vehicle: { registration: string | null } | null;
  };
  const q = data as Row | null;
  if (!q) return;
  if (q.deposit_paid_at) return;

  const { error: paidErr } = await admin
    .from("quotes")
    .update({
      deposit_paid_at: new Date().toISOString(),
      stripe_payment_intent_id: args.paymentIntentId,
      stripe_checkout_session_id: args.checkoutSessionId,
    })
    .eq("id", q.id)
    .is("deposit_paid_at", null);
  if (paidErr) throw new Error(`quote deposit not saved: ${paidErr.message}`);

  await logAudit({
    organizationId: q.organization_id,
    action: "quote.deposit_paid",
    entityType: "standalone_quote",
    entityId: q.id,
    metadata: { total: q.total, deposit_pence: args.amountPence, payment_intent_id: args.paymentIntentId },
  });

  void notifyStaffOfStandaloneDecision({
    quoteId: q.id,
    locationId: q.location_id,
    organizationId: q.organization_id,
    decision: "deposit_paid",
    declineReason: null,
    total: args.amountPence / 100,
    vehicleReg: q.vehicle?.registration ?? null,
    customerName: q.customer?.full_name ?? null,
    createdBy: q.created_by,
  });
}
