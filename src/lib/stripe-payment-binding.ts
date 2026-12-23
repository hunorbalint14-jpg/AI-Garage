import type { createAdminClient } from "@/lib/supabase/admin";
import { outstandingOf } from "@/lib/allocation";

// Binds a Stripe payment event to the record its metadata names (AI Scan
// alert #47).
//
// Connect webhooks deliver events from every connected account, and the
// handler finds the invoice / booking / quote to update from ids in the
// payment's metadata. The signature only proves Stripe sent the event, not
// that the payment was made to the garage that owns the record: a payment
// created on one connected account with another tenant's invoice_id in its
// metadata used to mark that tenant's invoice paid without them being paid.
//
// So before applying a payment we check that:
//   - the event came from the connected account of the organisation that owns
//     the record (record -> location -> organization.stripe_account_id), and
//   - for invoices, the amount received covers what is still owed on the
//     invoice (the pay route charges exactly that).
// Booking and quote deposit amounts depend on per-branch settings at checkout
// time, so those are bound by account only.

type Admin = ReturnType<typeof createAdminClient>;

export type PaymentTargetKind = "invoice" | "booking" | "quote" | "location" | "organization";

export type PaymentTarget = {
  stripeAccountId: string | null;
  // Pence the payment must cover; null when the amount is not checked.
  duePence: number | null;
};

export type PaymentBindingResult =
  | { ok: true }
  | { ok: false; reason: "not-found" | "wrong-account" | "underpaid" };

export function checkPaymentBinding(args: {
  eventAccount: string | null | undefined;
  target: PaymentTarget | null;
  paidPence: number | null | undefined;
}): PaymentBindingResult {
  const { eventAccount, target, paidPence } = args;
  if (!target) return { ok: false, reason: "not-found" };
  if (!eventAccount || !target.stripeAccountId || eventAccount !== target.stripeAccountId) {
    return { ok: false, reason: "wrong-account" };
  }
  if (target.duePence !== null) {
    const paid = Number(paidPence);
    if (!Number.isFinite(target.duePence) || !Number.isFinite(paid) || paid < target.duePence) {
      return { ok: false, reason: "underpaid" };
    }
  }
  return { ok: true };
}

const TABLE = { invoice: "invoices", booking: "bookings", quote: "quotes" } as const satisfies Record<
  Exclude<PaymentTargetKind, "location" | "organization">,
  string
>;

// Postgres "invalid input syntax", here for a uuid column.
const MALFORMED_ID = "22P02";

// Loads what checkPaymentBinding needs for a record. Throws on a database
// error so the webhook returns 500 and Stripe retries, rather than dropping a
// real payment on a transient failure. Returns null when the record (or its
// branch) does not exist, which includes ids that aren't uuids: metadata is
// free text on any connected account, and no retry can make such an id match.
export async function loadPaymentTarget(
  admin: Admin,
  kind: PaymentTargetKind,
  id: string,
): Promise<PaymentTarget | null> {
  if (kind === "organization") {
    const { data, error } = await admin
      .from("organizations")
      .select("stripe_account_id")
      .eq("id", id)
      .maybeSingle();
    if (error?.code === MALFORMED_ID) return null;
    if (error) throw new Error(`payment binding: organization lookup failed: ${error.message}`);
    if (!data) return null;
    return { stripeAccountId: (data as { stripe_account_id: string | null }).stripe_account_id, duePence: null };
  }

  if (kind === "location") return accountForLocation(admin, id, null);

  const { data: row, error } = await admin
    .from(TABLE[kind])
    .select(kind === "invoice" ? "location_id, total, amount_paid" : "location_id")
    .eq("id", id)
    .maybeSingle();
  if (error?.code === MALFORMED_ID) return null;
  if (error) throw new Error(`payment binding: ${kind} lookup failed: ${error.message}`);
  if (!row) return null;
  const record = row as unknown as { location_id: string | null; total: number; amount_paid?: number | null };
  if (!record.location_id) return null;
  return accountForLocation(
    admin,
    record.location_id,
    kind === "invoice" ? Math.round(outstandingOf(record) * 100) : null,
  );
}

async function accountForLocation(
  admin: Admin,
  locationId: string,
  duePence: number | null,
): Promise<PaymentTarget | null> {
  const { data: loc, error } = await admin
    .from("locations")
    .select("organization:organizations!organization_id(stripe_account_id)")
    .eq("id", locationId)
    .maybeSingle();
  if (error?.code === MALFORMED_ID) return null;
  if (error) throw new Error(`payment binding: location lookup failed: ${error.message}`);
  const org = (loc as { organization: { stripe_account_id: string | null } | null } | null)?.organization;
  if (!org) return null;
  return { stripeAccountId: org.stripe_account_id, duePence };
}

// Load + check in one step, logging why a payment was not applied.
export async function paymentIsBound(
  admin: Admin,
  args: {
    eventId: string;
    eventType: string;
    eventAccount: string | null | undefined;
    kind: PaymentTargetKind;
    id: string;
    paidPence: number | null | undefined;
  },
): Promise<boolean> {
  const target = await loadPaymentTarget(admin, args.kind, args.id);
  const result = checkPaymentBinding({ eventAccount: args.eventAccount, target, paidPence: args.paidPence });
  if (!result.ok) {
    console.error("[stripe-webhook] payment not applied: it does not match its record", {
      eventId: args.eventId,
      type: args.eventType,
      kind: args.kind,
      id: args.id,
      reason: result.reason,
      eventAccount: args.eventAccount ?? null,
      paidPence: args.paidPence ?? null,
      duePence: target?.duePence ?? null,
    });
  }
  return result.ok;
}
