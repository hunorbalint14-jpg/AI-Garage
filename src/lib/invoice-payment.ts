import type { createAdminClient } from "@/lib/supabase/admin";
import { createStaffNotification } from "@/lib/staff-notifications";
import { logAudit } from "@/lib/audit";

type Admin = ReturnType<typeof createAdminClient>;

/**
 * Save a Stripe payment on its invoice. True if this payment settled it. An
 * invoice already settled keeps its first payment, and a second one raises a
 * refund notice. Stripe reports one payment through two events, so only the
 * checkout one (it has a session id) raises it. Throws if the save fails, so
 * Stripe sends the payment again.
 */
export async function recordInvoicePayment(
  admin: Admin,
  invoiceId: string,
  payment: { paymentIntentId: string | null; pence: number | null; sessionId?: string },
): Promise<boolean> {
  const now = new Date().toISOString();
  const { data, error } = await admin
    .from("invoices")
    .update({
      status: "paid",
      paid_at: now,
      stripe_paid_at: now,
      stripe_paid_amount_pence: payment.pence,
      stripe_payment_intent_id: payment.paymentIntentId,
      ...(payment.sessionId ? { stripe_checkout_session_id: payment.sessionId } : {}),
    })
    .eq("id", invoiceId)
    .in("status", ["draft", "sent"])
    .select("id");
  if (error) throw new Error(`invoice payment not saved: ${error.message}`);
  if (data?.length) return true;
  if (!payment.sessionId) return false;

  const { data: settled, error: readError } = await admin
    .from("invoices")
    .select("invoice_number, location_id, organization_id, stripe_payment_intent_id")
    .eq("id", invoiceId)
    .maybeSingle();
  if (readError) throw new Error(`invoice lookup: ${readError.message}`);
  if (!settled || settled.stripe_payment_intent_id === payment.paymentIntentId) return false;

  const amount = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format((payment.pence ?? 0) / 100);
  await createStaffNotification({
    userId: null,
    locationId: settled.location_id,
    organizationId: settled.organization_id,
    kind: "invoice.refund_due",
    title: `Refund due: invoice ${settled.invoice_number} was paid twice`,
    body: `A second payment of ${amount} arrived. Refund payment ${payment.paymentIntentId} in Stripe.`,
    href: `/staff/invoices/${invoiceId}`,
    entityType: "invoice",
    entityId: invoiceId,
  });
  await logAudit({
    organizationId: settled.organization_id,
    action: "invoice.paid_twice",
    entityType: "invoice",
    entityId: invoiceId,
    metadata: { amount_pence: payment.pence, stripe_payment_intent_id: payment.paymentIntentId },
  });
  return false;
}
