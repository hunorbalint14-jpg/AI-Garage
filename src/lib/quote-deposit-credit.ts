import type { createAdminClient } from "@/lib/supabase/admin";
import { applyAccountPayment } from "@/lib/account-payments";

type Admin = ReturnType<typeof createAdminClient>;

const REFERENCE = "Quote deposit ";

// Takes the quote deposits a customer already paid online off a new invoice.
// Each one goes into the payments ledger against that invoice, so the pay link,
// reminders and statements all see it. The caller must undo the invoice on error:
// without the credit the customer would be asked for the deposit twice.
// shortcut: a deposit refunded in the Stripe dashboard still counts, until refunds are recorded on quotes.
export async function creditQuoteDeposits(
  admin: Admin,
  args: { invoiceId: string; organizationId: string; locationId: string; customerId: string; jobIds: string[] },
): Promise<{ error: string } | { credited: number; allocationIds: string[] }> {
  // A quote reaches a job directly, or through the booking it was converted to.
  const { data: jobs, error: jobsErr } = await admin.from("jobs").select("booking_id").in("id", args.jobIds);
  if (jobsErr) return { error: jobsErr.message };
  const bookingIds = (jobs ?? []).map((j) => j.booking_id as string | null).filter((id) => id !== null);
  const { data: bookings, error: bookingsErr } = bookingIds.length
    ? await admin.from("bookings").select("from_quote_id").in("id", bookingIds)
    : { data: [], error: null };
  if (bookingsErr) return { error: bookingsErr.message };
  const quoteIds = (bookings ?? []).map((b) => b.from_quote_id as string | null).filter((id) => id !== null);

  const paidQuotes = () =>
    admin
      .from("quotes")
      .select("id, deposit_amount, deposit_paid_at")
      .eq("organization_id", args.organizationId)
      .not("deposit_paid_at", "is", null);
  const found = await Promise.all([
    paidQuotes().in("job_id", args.jobIds),
    ...(quoteIds.length ? [paidQuotes().in("id", quoteIds)] : []),
  ]);

  const deposits = new Map<string, { amount: number; paidAt: string }>();
  for (const { data, error } of found) {
    if (error) return { error: error.message };
    for (const q of (data ?? []) as { id: string; deposit_amount: number | null; deposit_paid_at: string }[]) {
      if (Number(q.deposit_amount) > 0) {
        deposits.set(REFERENCE + q.id, { amount: Number(q.deposit_amount), paidAt: q.deposit_paid_at });
      }
    }
  }
  if (deposits.size === 0) return { credited: 0, allocationIds: [] };

  const { data: used, error: usedErr } = await admin
    .from("payments")
    .select("reference")
    .eq("organization_id", args.organizationId)
    .in("reference", [...deposits.keys()]);
  if (usedErr) return { error: usedErr.message };
  for (const p of used ?? []) deposits.delete(p.reference as string);

  let credited = 0;
  const allocationIds: string[] = [];
  for (const [reference, { amount, paidAt }] of deposits) {
    const applied = await applyAccountPayment(admin, {
      organizationId: args.organizationId,
      customerId: args.customerId,
      locationId: args.locationId,
      invoiceId: args.invoiceId,
      amount,
      method: "card",
      reference,
      receivedAt: paidAt.slice(0, 10),
    });
    if ("error" in applied) return applied;
    credited += amount - applied.unallocated;
    allocationIds.push(...applied.allocationIds);
  }
  return { credited: Math.round(credited * 100) / 100, allocationIds };
}

// Clears the way to delete an invoice: its deposits go back to being unused, so
// the next invoice for the job picks them up. Any other payment blocks it.
export async function releaseQuoteDeposits(admin: Admin, invoiceId: string): Promise<{ error: string } | null> {
  const { data, error } = await admin
    .from("payment_allocations")
    .select("payment_id, payment:payments(reference)")
    .eq("invoice_id", invoiceId);
  if (error) return { error: error.message };
  const rows = (data ?? []) as unknown as { payment_id: string; payment: { reference: string | null } | null }[];
  if (rows.length === 0) return null;
  if (rows.some((r) => !r.payment?.reference?.startsWith(REFERENCE))) {
    return { error: "This invoice has payments recorded against it, so it can't be deleted." };
  }
  // Allocations go with their payment (on delete cascade).
  const { error: delErr } = await admin.from("payments").delete().in("id", rows.map((r) => r.payment_id));
  return delErr ? { error: delErr.message } : null;
}
