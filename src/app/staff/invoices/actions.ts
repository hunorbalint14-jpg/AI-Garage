"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { garageLabel } from "@/lib/garage-identity";
import { tenantPayUrl, stripe } from "@/lib/stripe";
import { buildInvoiceHtml } from "@/lib/invoice-html";
import { pushInvoiceToAccounting, pushAllocationToAccounting, pushPaymentToAccounting, pushCreditNoteToAccounting, voidInvoiceInAccounting } from "@/lib/accounting/sync";
import { recordRefundCreditNote, recomputeInvoiceRefundStatus } from "@/lib/credit-notes";
import {
  getCustomerPlanState,
  coverInvoiceLines,
  computeMemberDiscount,
  discountDescription,
  finalizeCoverage,
} from "@/lib/service-plans";
import { computeInvoiceVat, STANDARD_VAT_RATE } from "@/lib/vat";
import { nextDocumentNumber } from "@/lib/document-numbers";
import { creditQuoteDeposits, releaseQuoteDeposits } from "@/lib/quote-deposit-credit";
import { outstandingOf } from "@/lib/allocation";
import { consolidatedInvoiceLines } from "@/lib/account";
import { logAudit } from "@/lib/audit";

export type CreateInvoiceResult = { error: string } | { success: true; invoiceId: string };

export async function createInvoiceFromJob(jobId: string): Promise<CreateInvoiceResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "invoices")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const [jobRes, itemsRes] = await Promise.all([
    admin
      .from("jobs")
      .select("id, location_id, customer_id, status, booking_id")
      .eq("id", jobId)
      .maybeSingle(),
    admin
      .from("job_items")
      .select("id, description, type, quantity, unit_price, service_id, vat_rate")
      .eq("job_id", jobId),
  ]);

  const job = jobRes.data as {
    id: string; location_id: string; customer_id: string | null; status: string; booking_id: string | null;
  } | null;
  if (!job || job.location_id !== ctx.location.id) return { error: "Job not found." };
  if (job.status === "open") return { error: "Complete the job before creating an invoice." };
  if (job.status === "invoiced") return { error: "Invoice already exists for this job." };

  const items = (itemsRes.data ?? []) as {
    id: string; description: string; type: string; quantity: number; unit_price: number; service_id: string | null; vat_rate: number | null;
  }[];

  const subtotal = items.reduce((sum, i) => sum + Number(i.quantity) * Number(i.unit_price), 0);

  // An unregistered org charges no VAT at all; otherwise each line carries the
  // rate snapshotted when it was added (MOT fees 0%, parts/labour 20%, …).
  const { data: orgVat } = await admin
    .from("organizations")
    .select("vat_registered")
    .eq("id", ctx.organization.id)
    .maybeSingle();
  const vatRegistered = (orgVat as { vat_registered: boolean | null } | null)?.vat_registered !== false;

  // Membership benefits — included services are free (£0) under the same rules as
  // at booking (funded, past the start date, allowance left); the plan discount
  // then applies to the rest.
  let membershipCredit = 0;
  let membershipCreditDescription: string | null = null;
  let usageWrites: { service_id: string; covered_qty: number; walk_in_pence: number }[] = [];
  let memberSubscriptionId: string | null = null;
  let memberPeriodEnd: string | null = null;
  let discountAmount = 0;
  let discountDescriptionText: string | null = null;

  const benefits = job.customer_id
    ? await getCustomerPlanState(admin, job.customer_id, ctx.location.id)
    : null;

  if (benefits) {
    const { coveredValue, perService } = coverInvoiceLines(
      benefits,
      items.map((i) => ({
        service_id: i.service_id,
        quantity: Number(i.quantity),
        unit_price: Number(i.unit_price),
        vatRate: vatRegistered ? (i.vat_rate == null ? STANDARD_VAT_RATE : Number(i.vat_rate)) : 0,
      })),
    );
    if (coveredValue > 0) {
      membershipCredit = coveredValue;
      membershipCreditDescription = `${benefits.planName} – included services`;
      memberSubscriptionId = benefits.subscriptionId;
      memberPeriodEnd = benefits.currentPeriodEnd;
      usageWrites = [...perService.entries()].map(([service_id, { qty, walkInPence }]) => ({
        service_id,
        covered_qty: qty,
        walk_in_pence: walkInPence,
      }));
    }
  }

  // A booking covered at booking time already reserved its allowance — fold that
  // pre-reserved value into the credit (the reservation is finalised below). The
  // plan state above counts the reservation, so the generic coverage won't
  // double-cover the same line.
  if (job.booking_id) {
    const { data: reserved } = await admin
      .from("plan_service_usage")
      .select("plan_subscription_id, service_id, period_end, walk_in_pence")
      .eq("booking_id", job.booking_id)
      .eq("status", "reserved");
    const rrows = (reserved ?? []) as { plan_subscription_id: string; service_id: string; period_end: string | null; walk_in_pence: number }[];
    // The reserved price can include VAT but the credit is net, so it is capped
    // at the service's own line; otherwise it would also pay for other work.
    const reservedCredit = rrows.reduce((s, r) => {
      const line = items.find((i) => i.service_id === r.service_id);
      const net = line ? Number(line.unit_price) * Math.min(1, Number(line.quantity)) : 0;
      return s + Math.min(net, Number(r.walk_in_pence) / 100);
    }, 0);
    if (reservedCredit > 0) {
      membershipCredit = Math.round((membershipCredit + reservedCredit) * 100) / 100;
      membershipCreditDescription = membershipCreditDescription ?? `${benefits?.planName ?? "Plan"} – included services`;
      memberSubscriptionId = memberSubscriptionId ?? rrows[0]?.plan_subscription_id ?? null;
      memberPeriodEnd = memberPeriodEnd ?? rrows[0]?.period_end ?? null;
    }
  }

  // Discount on the amount still payable after all membership coverage,
  // including a service reserved at booking.
  if (benefits?.discount) {
    const base = Math.max(0, subtotal - membershipCredit);
    discountAmount = computeMemberDiscount(base, benefits.discount);
    if (discountAmount > 0) discountDescriptionText = discountDescription(benefits.planName, benefits.discount);
  }

  // Per-line VAT with deductions (credit + discount) applied pro-rata; the
  // blended effective rate is stored on the invoice so refund credit-note
  // splitting stays consistent.
  const { vatAmount, effectiveRate: vatRate } = computeInvoiceVat(
    items.map((i) => ({
      net: Number(i.unit_price),
      quantity: Number(i.quantity),
      vatRate: vatRegistered ? (i.vat_rate == null ? STANDARD_VAT_RATE : Number(i.vat_rate)) : 0,
    })),
    membershipCredit + discountAmount,
  );
  const netPayable = Math.max(0, Math.round((subtotal - membershipCredit - discountAmount) * 100) / 100);
  const total = Math.round((netPayable + vatAmount) * 100) / 100;

  // Take the next branch-prefixed invoice number atomically — never derived
  // from a row count (racy, and reuses numbers after a draft delete).
  const allocated = await nextDocumentNumber(admin, ctx.location.id, "invoice");
  if ("error" in allocated) {
    return { error: `Could not allocate an invoice number: ${allocated.error}` };
  }
  const invoiceNumber = allocated.number;
  const today = new Date();
  const due = new Date(today);
  // Account customers (#504) get their agreed terms; everyone else the
  // 30-day default.
  let termsDays = 30;
  if (job.customer_id) {
    const { data: acct } = await admin
      .from("customers")
      .select("account_customer, payment_terms_days")
      .eq("id", job.customer_id)
      .maybeSingle();
    const a = acct as { account_customer: boolean; payment_terms_days: number } | null;
    if (a?.account_customer) termsDays = Number(a.payment_terms_days ?? 30);
  }
  due.setDate(due.getDate() + termsDays);

  const { data: invoice, error } = await admin
    .from("invoices")
    .insert({
      location_id: ctx.location.id,
      customer_id: job.customer_id,
      job_id: jobId,
      invoice_number: invoiceNumber,
      subtotal,
      vat_rate: vatRate,
      vat_amount: vatAmount,
      total,
      discount_amount: discountAmount,
      discount_description: discountDescriptionText,
      membership_credit_amount: membershipCredit,
      membership_credit_description: membershipCreditDescription,
      issued_at: today.toISOString().split("T")[0],
      due_at: due.toISOString().split("T")[0],
    })
    .select("id")
    .single();

  // One invoice per job is a database rule, so a second click at the same moment stops here.
  if (error) return { error: error.code === "23505" ? "Invoice already exists for this job." : error.message };

  const deposits = job.customer_id
    ? await creditQuoteDeposits(admin, {
        invoiceId: invoice.id,
        organizationId: ctx.organization.id,
        locationId: ctx.location.id,
        customerId: job.customer_id,
        jobIds: [jobId],
      })
    : { credited: 0, allocationIds: [] };
  if ("error" in deposits) {
    console.error("[invoices/createInvoiceFromJob] deposit credit failed", deposits.error);
    await releaseQuoteDeposits(admin, invoice.id);
    await admin.from("invoices").delete().eq("id", invoice.id);
    return { error: "Could not take the customer's deposit off the invoice. Try again." };
  }

  await admin.from("jobs").update({ status: "invoiced" }).eq("id", jobId);

  // Record consumed allowance against this period so it can't be claimed twice.
  // Deleting the invoice (reopen) cascades these away via invoice_id FK.
  if (usageWrites.length > 0 && memberSubscriptionId && memberPeriodEnd) {
    await admin.from("plan_service_usage").insert(
      usageWrites.map((u) => ({
        plan_subscription_id: memberSubscriptionId,
        service_id: u.service_id,
        invoice_id: invoice.id,
        period_end: memberPeriodEnd,
        covered_qty: u.covered_qty,
        walk_in_pence: u.walk_in_pence,
      })),
    );
  }

  // Finalise a covered booking's reservation against this invoice (reserved →
  // consumed) so the drawn allowance + value are permanently recorded.
  if (job.booking_id) {
    await finalizeCoverage(admin, job.booking_id, invoice.id);
  }

  // Fire-and-forget: push to the accounting provider. Logs internally,
  // never blocks the staff response.
  after(pushInvoiceToAccounting(invoice.id).then(async () => {
    for (const id of deposits.allocationIds) await pushAllocationToAccounting(id);
  }).catch((err) =>
    console.error("[invoices/createInvoiceFromJob] accounting push failed", err),
  ));

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "invoice.create",
    entityType: "invoice",
    entityId: invoice.id,
    metadata: { invoice_number: invoiceNumber, job_id: jobId, total, discount_amount: discountAmount, membership_credit_amount: membershipCredit, deposits_credited: deposits.credited },
  });

  revalidatePath(`/staff/jobs/${jobId}`);
  revalidatePath("/staff/invoices");
  revalidatePath("/staff/revenue");
  return { success: true, invoiceId: invoice.id };
}

export type InvoiceActionResult = { error: string } | { success: true };

// Only these can still be sent, marked paid or deleted. A part-paid invoice is "sent".
const UNPAID = ["draft", "sent"];
const CLOSED = "This invoice is already paid or refunded.";

export async function sendInvoice(invoiceId: string): Promise<InvoiceActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "invoices")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const [invoiceRes, orgRes, locRes] = await Promise.all([
    admin
      .from("invoices")
      .select("id, location_id, status, invoice_number, subtotal, vat_rate, vat_amount, total, amount_paid, discount_amount, discount_description, membership_credit_amount, membership_credit_description, issued_at, due_at, notes, customer:customers(full_name, email), job:jobs(id)")
      .eq("id", invoiceId)
      .maybeSingle(),
    admin
      .from("organizations")
      .select("name, phone, logo_url, primary_color, stripe_account_id, stripe_charges_enabled, vat_registered, vat_number")
      .eq("id", ctx.organization.id)
      .maybeSingle(),
    admin.from("locations").select("address").eq("id", ctx.location.id).maybeSingle(),
  ]);
  const locationAddress = (locRes.data as { address: string | null } | null)?.address ?? null;

  type InvoiceRow = {
    id: string; location_id: string; status: string; invoice_number: string;
    subtotal: number; vat_rate: number; vat_amount: number; total: number; amount_paid: number;
    discount_amount: number; discount_description: string | null;
    membership_credit_amount: number; membership_credit_description: string | null;
    issued_at: string; due_at: string; notes: string | null;
    customer: { full_name: string | null; email: string | null } | null;
    job: { id: string } | null;
  };

  const invoice = invoiceRes.data as InvoiceRow | null;
  if (!invoice || invoice.location_id !== ctx.location.id) return { error: "Invoice not found." };
  if (!UNPAID.includes(invoice.status)) return { error: CLOSED };
  if (!invoice.customer?.email) return { error: "Customer has no email address." };

  const itemsRes = invoice.job
    ? await admin.from("job_items").select("description, type, quantity, unit_price").eq("job_id", invoice.job.id)
    : // Consolidated (#504): a line per member job.
      { data: await consolidatedInvoiceLines(admin, invoiceId) };

  const org = orgRes.data as {
    name: string;
    phone: string | null;
    logo_url: string | null;
    primary_color: string | null;
    stripe_account_id: string | null;
    stripe_charges_enabled: boolean | null;
    vat_registered: boolean | null;
    vat_number: string | null;
  } | null;
  const garageName = org?.name ?? ctx.organization.name;
  const where = garageLabel({ orgName: garageName, locationName: ctx.location.name });
  const canPayOnline = !!org?.stripe_account_id && !!org?.stripe_charges_enabled;
  const due = outstandingOf(invoice);
  const payUrl = canPayOnline && due > 0 ? tenantPayUrl(invoice.id) : null;

  const html = buildInvoiceHtml({
    invoiceNumber: invoice.invoice_number,
    issuedAt: invoice.issued_at,
    dueAt: invoice.due_at,
    garageName,
    locationName: ctx.location.name,
    garageAddress: locationAddress,
    garagePhone: org?.phone ?? null,
    garageEmail: ctx.user.email ?? null,
    vatNumber: org?.vat_registered !== false ? org?.vat_number ?? null : null,
    logoUrl: org?.logo_url ?? null,
    brandColor: org?.primary_color ?? "#1f2937",
    customerName: invoice.customer.full_name ?? "Customer",
    items: (itemsRes.data ?? []) as { description: string; type: string; quantity: number; unit_price: number }[],
    subtotal: invoice.subtotal,
    vatRate: invoice.vat_rate,
    vatAmount: invoice.vat_amount,
    total: invoice.total,
    amountPaid: Number(invoice.amount_paid),
    discountAmount: invoice.discount_amount,
    discountDescription: invoice.discount_description,
    membershipCreditAmount: invoice.membership_credit_amount,
    membershipCreditDescription: invoice.membership_credit_description,
    notes: invoice.notes,
    payUrl,
  });

  const fmt = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

  const payLine = payUrl ? `\nPay online: ${payUrl}\n` : "";
  const emailResult = await sendEmail({
    to: invoice.customer.email,
    organizationId: ctx.organization.id,
    locationId: ctx.location.id,
    subject: `Invoice ${invoice.invoice_number} from ${where} — ${fmt(due)} due ${new Date(invoice.due_at).toLocaleDateString("en-GB")}`,
    text: `Invoice ${invoice.invoice_number} from ${where}. Total: ${fmt(invoice.total)}.${invoice.amount_paid > 0 ? ` Already paid: ${fmt(invoice.amount_paid)}. Still to pay: ${fmt(due)}.` : ""} Due: ${new Date(invoice.due_at).toLocaleDateString("en-GB")}.${payLine}Please view this email in an HTML client for the full invoice.`,
    html,
  });

  if (!emailResult.success) return { error: emailResult.error };

  // Only a draft moves: one paid while the email was going out stays paid.
  await admin.from("invoices").update({ status: "sent" }).eq("id", invoiceId).eq("status", "draft");

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "invoice.send",
    entityType: "invoice",
    entityId: invoiceId,
    metadata: {
      invoice_number: invoice.invoice_number,
      recipient: invoice.customer.email,
      total: invoice.total,
    },
  });

  revalidatePath(`/staff/invoices/${invoiceId}`);
  revalidatePath("/staff/invoices");
  revalidatePath("/staff/revenue");
  return { success: true };
}

export async function markInvoicePaid(invoiceId: string): Promise<InvoiceActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "invoices")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data: invoice } = await admin
    .from("invoices")
    .select("id, total, amount_paid, location_id")
    .eq("id", invoiceId)
    .eq("location_id", ctx.location.id)
    .maybeSingle();
  if (!invoice) return { error: "Invoice not found." };

  const paidAt = new Date().toISOString();
  const { data: marked, error } = await admin
    .from("invoices")
    .update({ status: "paid", paid_at: paidAt })
    .eq("id", invoiceId)
    .eq("location_id", ctx.location.id)
    .in("status", UNPAID)
    .select("id");

  if (error) return { error: error.message };
  if (!marked?.length) return { error: CLOSED };

  // Sync the payment to the accounting provider, fire-and-forget.
  after(pushPaymentToAccounting({
    invoiceId,
    amountPence: Math.round(outstandingOf(invoice) * 100),
    paymentDate: paidAt,
    reference: "Manual mark-as-paid",
  }).catch((err) =>
    console.error("[invoices/markInvoicePaid] accounting push failed", err),
  ));

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "invoice.mark_paid",
    entityType: "invoice",
    entityId: invoiceId,
    metadata: { total: invoice.total, paid_at: paidAt },
  });

  revalidatePath(`/staff/invoices/${invoiceId}`);
  revalidatePath("/staff/invoices");
  revalidatePath("/staff/revenue");
  return { success: true };
}

// Refund a paid invoice (full or partial). If it was paid online, issues a
// Stripe refund on the org's Connect account; otherwise records a cash credit
// note. Either way a credit_notes row is written, the invoice status moves to
// part_refunded / refunded, and a credit note is pushed to the
// accounting provider.
export async function refundInvoice(
  invoiceId: string,
  args: { amountPence?: number; reason?: string },
): Promise<InvoiceActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "invoices")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data: invoice } = await admin
    .from("invoices")
    .select("id, location_id, customer_id, total, vat_rate, status, stripe_payment_intent_id, stripe_paid_amount_pence")
    .eq("id", invoiceId)
    .eq("location_id", ctx.location.id)
    .maybeSingle();
  if (!invoice) return { error: "Invoice not found." };

  type Inv = {
    customer_id: string | null;
    total: number;
    vat_rate: number;
    status: string;
    stripe_payment_intent_id: string | null;
    stripe_paid_amount_pence: number | null;
  };
  const inv = invoice as unknown as Inv;
  if (inv.status !== "paid" && inv.status !== "part_refunded") {
    return { error: "Only a paid invoice can be refunded." };
  }

  const paidPence = inv.stripe_paid_amount_pence ?? Math.round(Number(inv.total) * 100);
  const { data: priorCns } = await admin.from("credit_notes").select("total").eq("invoice_id", invoiceId);
  const priorRefundedPence = Math.round(
    ((priorCns ?? []) as { total: number }[]).reduce((s, c) => s + (Number(c.total) || 0), 0) * 100,
  );
  const remainingPence = Math.max(0, paidPence - priorRefundedPence);

  const grossPence = args.amountPence && args.amountPence > 0 ? Math.round(args.amountPence) : remainingPence;
  if (grossPence <= 0) return { error: "Nothing left to refund." };
  if (grossPence > remainingPence) return { error: "Refund exceeds the remaining paid amount." };
  const reason = args.reason?.trim().slice(0, 500) || null;

  // Online refund via Stripe if this invoice was paid through Stripe.
  let stripeRefundId: string | null = null;
  if (inv.stripe_payment_intent_id) {
    const { data: org } = await admin
      .from("organizations")
      .select("stripe_account_id")
      .eq("id", ctx.organization.id)
      .maybeSingle();
    const acct = (org as { stripe_account_id: string | null } | null)?.stripe_account_id;
    if (!acct) return { error: "The garage's Stripe account isn't connected." };
    try {
      // Same refund, same key: two clicks, or a try again after our save failed, refund once.
      const key = `refund-${invoiceId}-${priorRefundedPence}-${grossPence}`;
      const send = (idempotencyKey: string) =>
        stripe.refunds.create(
          { payment_intent: inv.stripe_payment_intent_id!, amount: grossPence, metadata: { invoice_id: invoiceId } },
          { stripeAccount: acct, idempotencyKey },
        );
      const refund = await send(key).catch((err: { headers?: Record<string, string> }) => {
        // Stripe repeats an old refusal for the same key, so ask again under a new one.
        // shortcut: the new key holds for a minute, use a saved attempt id if refusals get common.
        if (err.headers?.["idempotent-replayed"] !== "true") throw err;
        return send(`${key}-${Math.floor(Date.now() / 60_000)}`);
      });
      stripeRefundId = refund.id;
    } catch (err) {
      return { error: `Stripe refund failed: ${(err as Error).message}` };
    }
  }

  const { creditNoteId } = await recordRefundCreditNote(admin, {
    invoiceId,
    locationId: ctx.location.id,
    customerId: inv.customer_id,
    grossPence,
    vatRate: Number(inv.vat_rate) || 0,
    reason,
    stripeRefundId,
    createdBy: ctx.user.id,
  });
  if (!creditNoteId) {
    return {
      error: stripeRefundId
        ? "The money was refunded, but the credit note isn't saved yet. Reload this page in a few minutes before you refund again."
        : "The refund wasn't saved. Please try again.",
    };
  }
  await recomputeInvoiceRefundStatus(admin, invoiceId);

  after(pushCreditNoteToAccounting(creditNoteId).catch((err) =>
    console.error("[invoices/refundInvoice] accounting credit note push failed", err),
  ));

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "invoice.refund",
    entityType: "invoice",
    entityId: invoiceId,
    metadata: { gross_pence: grossPence, online: !!stripeRefundId, stripe_refund_id: stripeRefundId, credit_note_id: creditNoteId, reason },
  });

  revalidatePath(`/staff/invoices/${invoiceId}`);
  revalidatePath("/staff/invoices");
  revalidatePath("/staff/revenue");
  return { success: true };
}

export async function deleteInvoice(invoiceId: string): Promise<InvoiceActionResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "invoices")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data: invoice } = await admin
    .from("invoices")
    .select("id, location_id, job_id, status, invoice_number, accounting_invoice_id")
    .eq("id", invoiceId)
    .maybeSingle();

  if (!invoice || invoice.location_id !== ctx.location.id) return { error: "Invoice not found." };
  if (!UNPAID.includes(invoice.status)) return { error: "Only an unpaid invoice can be deleted." };

  const blocked = await releaseQuoteDeposits(admin, invoiceId);
  if (blocked) return blocked;
  const { error: deleteErr } = await admin.from("invoices").delete().eq("id", invoiceId);
  if (deleteErr) return { error: deleteErr.message };

  if (invoice.job_id) {
    await admin.from("jobs").update({ status: "complete" }).eq("id", invoice.job_id);
  }

  // Void the already-pushed provider invoice — deleting only locally left
  // an authorised sales invoice alive in the accounting package (an MTD
  // digital-record divergence the accountant had to find by hand).
  // Best-effort: a failed void lands in the sync log / books health.
  if (invoice.accounting_invoice_id) {
    voidInvoiceInAccounting({
      organizationId: ctx.organization.id,
      externalInvoiceId: invoice.accounting_invoice_id as string,
      invoiceId,
    }).catch((err) => console.error("[invoices/deleteInvoice] provider void failed", err));
  }

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "invoice.delete",
    entityType: "invoice",
    entityId: invoiceId,
    metadata: {
      job_id: invoice.job_id,
      prior_status: invoice.status,
      invoice_number: invoice.invoice_number,
      provider_invoice_voided: !!invoice.accounting_invoice_id,
    },
  });

  revalidatePath("/staff/invoices");
  revalidatePath("/staff/revenue");
  redirect("/staff/invoices");
}
