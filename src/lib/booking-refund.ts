import type { createAdminClient } from "@/lib/supabase/admin";
import { createStaffNotification } from "@/lib/staff-notifications";

type Admin = ReturnType<typeof createAdminClient>;

/** What the customer paid online for a booking and hasn't had back in full, or null. */
export async function onlinePaymentToRefund(
  admin: Admin,
  bookingId: string,
): Promise<{ amount: string; invoiceId: string | null } | null> {
  const [{ data: booking }, { data: invoice }] = await Promise.all([
    admin.from("bookings").select("paid_at, paid_amount_pence").eq("id", bookingId).maybeSingle(),
    admin.from("invoices").select("id, status").eq("booking_id", bookingId).maybeSingle(),
  ]);
  const paid = booking as { paid_at: string | null; paid_amount_pence: number | null } | null;
  if (!paid?.paid_at || invoice?.status === "refunded") return null;
  return {
    amount: new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format((paid.paid_amount_pence ?? 0) / 100),
    invoiceId: (invoice?.id as string | undefined) ?? null,
  };
}

/**
 * Save a Stripe payment on its booking, and confirm the booking if it was
 * waiting for it. One cancelled while the payment page was open stays
 * cancelled, and the garage is told to refund it. False if nothing matched.
 */
export async function recordBookingPayment(
  admin: Admin,
  bookingId: string,
  payment: { paid_at: string; paid_amount_pence: number | null; stripe_payment_intent_id: string | null; stripe_checkout_session_id: string },
): Promise<boolean> {
  const { data, error } = await admin.from("bookings").update(payment).eq("id", bookingId).select("id, status, location_id");
  if (error) console.error("[booking-payment] save failed", { bookingId, error: error.message });
  const booking = (data as { id: string; status: string; location_id: string }[] | null)?.[0];
  if (!booking) return false;

  if (booking.status === "cancelled") {
    await createStaffNotification({
      userId: null,
      locationId: booking.location_id,
      organizationId: null,
      kind: "booking.refund_due",
      title: "Refund due: a cancelled booking was paid for",
      body: "The customer paid after the booking was cancelled.",
      href: `/staff/bookings/${bookingId}`,
      entityType: "booking",
      entityId: bookingId,
    });
    return true;
  }
  const { error: statusError } = await admin
    .from("bookings")
    .update({ status: "scheduled" })
    .eq("id", bookingId)
    .eq("status", "payment_pending");
  if (statusError) console.error("[booking-payment] confirm failed", { bookingId, error: statusError.message });
  return true;
}
