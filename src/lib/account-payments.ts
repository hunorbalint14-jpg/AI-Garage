import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pushAllocationToAccounting } from "@/lib/accounting/sync";

// Shared account-payment applier (#504 → Stripe balance payments). One code
// path for "money arrived for this customer's account": staff-recorded
// payments (payment-actions) and Stripe balance checkouts (webhook) both land
// here, so allocation order, rollups and `paid` semantics can never diverge.

type Admin = SupabaseClient;

export type ApplyAccountPaymentArgs = {
  organizationId: string;
  customerId: string;
  locationId: string;
  amount: number;
  method: string;
  reference: string | null;
  /** ISO date; defaults to today. */
  receivedAt?: string | null;
  recordedBy?: string | null;
  /**
   * Put the money on this unpaid invoice only, drafts included, instead of the
   * oldest open ones. The caller pushes the returned allocations to accounting,
   * after the invoice itself.
   */
  invoiceId?: string;
};

export type ApplyAccountPaymentResult =
  | { error: string }
  | { paymentId: string; allocatedTo: number; unallocated: number; allocationIds: string[] };

export async function applyAccountPayment(
  admin: Admin,
  args: ApplyAccountPaymentArgs,
): Promise<ApplyAccountPaymentResult> {
  const amount = Math.round(Number(args.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Payment amount must be greater than 0." };

  // One database call, so two payments at the same moment can't cover the same invoice.
  const { data, error } = await admin.rpc("apply_account_payment", {
    p_organization_id: args.organizationId,
    p_customer_id: args.customerId,
    p_location_id: args.locationId,
    p_amount: amount,
    p_method: args.method,
    p_reference: args.reference?.trim().slice(0, 200) || null,
    p_received_at: args.receivedAt || null,
    p_recorded_by: args.recordedBy ?? null,
    p_invoice_id: args.invoiceId ?? null,
  });
  const applied = (data as { payment_id: string; unallocated: number; allocation_ids: string[] }[] | null)?.[0];
  if (error || !applied) return { error: error?.message ?? "Could not record the payment." };
  const allocationIds = applied.allocation_ids;

  // Fire-and-forget: each allocation becomes a provider payment against
  // its invoice (a re-keyed account payment breaks the MTD digital
  // link). The backfill cron sweeps any that fail here.
  for (const id of args.invoiceId ? [] : allocationIds) {
    after(pushAllocationToAccounting(id).catch((err) =>
      console.error("[account-payments] accounting allocation push failed", err),
    ));
  }

  return {
    paymentId: applied.payment_id,
    allocatedTo: allocationIds.length,
    unallocated: Number(applied.unallocated),
    allocationIds,
  };
}
