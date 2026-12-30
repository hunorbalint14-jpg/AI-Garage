import { allRows } from "@/lib/all-rows";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  pushAllocationToAccounting,
  pushCreditNoteToAccounting,
  pushInvoiceToAccounting,
  pushPaymentToAccounting,
} from "./sync";

// One sweep of everything the books-health panel counts as missing, capped
// per entity type: never tried first, then the ones tried longest ago, so
// items that can never sync don't keep newer ones out. Shared by the Settings
// "Retry sync now" button and the background retry cron — each push is
// individually idempotent, so re-running is always safe.

export type BackfillResult = { attempted: number; synced: number };

export async function runAccountingBackfill(
  orgId: string,
  connectedAt: string,
  cap = 20,
): Promise<BackfillResult> {
  const admin = createAdminClient();
  let attempted = 0;
  let synced = 0;

  // When each item last failed. A payment is logged under its invoice's id.
  const failures = await allRows<{ entity_id: string | null; created_at: string }>((from, to) =>
    admin
      .from("accounting_sync_log")
      .select("entity_id, created_at")
      .eq("organization_id", orgId)
      .eq("status", "failed")
      .gte("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString())
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  const lastFailed = new Map(failures.map((f) => [f.entity_id, Date.parse(f.created_at)]));
  const next = <T>(rows: T[], loggedAs: (row: T) => string) =>
    rows
      .sort((a, b) => (lastFailed.get(loggedAs(a)) ?? 0) - (lastFailed.get(loggedAs(b)) ?? 0))
      .slice(0, cap);

  const invoices = await allRows<{ id: string }>((from, to) =>
    admin
      .from("invoices")
      .select("id")
      .eq("organization_id", orgId)
      .is("accounting_invoice_id", null)
      .not("is_demo", "is", true)
      .gte("issued_at", connectedAt)
      .order("issued_at")
      .order("id")
      .range(from, to),
  );
  for (const row of next(invoices, (r) => r.id)) {
    attempted++;
    if (await pushInvoiceToAccounting(row.id)) synced++;
  }

  // Full-invoice payments — but NOT for invoices paid through account
  // payment allocations: those sync per allocation below, and pushing the
  // full total on top would double-pay the invoice provider-side.
  const unpaidSync = await allRows<{
    id: string;
    total: number;
    paid_at: string | null;
    payment_allocations: { id: string }[] | null;
  }>((from, to) =>
    admin
      .from("invoices")
      .select("id, total, paid_at, payment_allocations(id)")
      .eq("organization_id", orgId)
      .is("accounting_payment_id", null)
      .in("status", ["paid", "part_refunded", "refunded"])
      .not("is_demo", "is", true)
      .gte("issued_at", connectedAt)
      .order("issued_at")
      .order("id")
      .range(from, to),
  );
  for (const row of next(unpaidSync.filter((r) => !r.payment_allocations?.length), (r) => r.id)) {
    attempted++;
    const ok = await pushPaymentToAccounting({
      invoiceId: row.id,
      amountPence: Math.round(Number(row.total) * 100),
      paymentDate: row.paid_at ?? new Date().toISOString(),
      reference: "Sync retry",
    });
    if (ok) synced++;
  }

  // Account-payment allocations (#504) — the amounts actually received.
  const allocations = await allRows<{ id: string; invoice_id: string }>((from, to) =>
    admin
      .from("payment_allocations")
      .select("id, invoice_id, payment:payments!inner(organization_id, received_at), invoice:invoices!inner(is_demo)")
      .is("accounting_payment_id", null)
      .eq("payment.organization_id", orgId)
      .gte("payment.received_at", connectedAt.split("T")[0])
      .not("invoice.is_demo", "is", true)
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  for (const row of next(allocations, (r) => r.invoice_id)) {
    attempted++;
    if (await pushAllocationToAccounting(row.id)) synced++;
  }

  const creditNotes = await allRows<{ id: string }>((from, to) =>
    admin
      .from("credit_notes")
      .select("id")
      .eq("organization_id", orgId)
      .is("accounting_credit_note_id", null)
      .not("customer_id", "is", null)
      .gte("created_at", connectedAt)
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  for (const row of next(creditNotes, (r) => r.id)) {
    attempted++;
    if (await pushCreditNoteToAccounting(row.id)) synced++;
  }

  return { attempted, synced };
}
