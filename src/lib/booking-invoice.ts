import { createAdminClient } from "@/lib/supabase/admin";
import { nextDocumentNumber } from "@/lib/document-numbers";
import { vatRateFor, isVatTreatment } from "@/lib/vat";
import { sendEmail } from "@/lib/email";
import { buildInvoiceHtml } from "@/lib/invoice-html";
import { garageLabel } from "@/lib/garage-identity";
import { buyerTermsNote } from "@/lib/pre-purchase";
import { bookingInvoiceLines, visitAddressLine } from "@/lib/visits";
import { pushInvoiceToAccounting, pushPaymentToAccounting } from "@/lib/accounting/sync";

type GenerateArgs = {
  bookingId: string;
  amountPence: number;
  stripePaymentIntentId: string | null;
  stripeCheckoutSessionId: string | null;
};

// Called from the Stripe webhook after a booking payment succeeds. Inserts
// a paid invoice row tied to the booking, then sends the branded invoice
// email to the customer. Idempotent: if an invoice already exists for this
// booking the function exits silently. Throws when the invoice can't be saved,
// so Stripe sends the payment again.
export async function generateInvoiceForPaidBooking({
  bookingId,
  amountPence,
  stripePaymentIntentId,
  stripeCheckoutSessionId,
}: GenerateArgs): Promise<void> {
  const admin = createAdminClient();

  // Idempotency: skip if an invoice for this booking already exists.
  const { data: existing, error: existingErr } = await admin
    .from("invoices")
    .select("id")
    .eq("booking_id", bookingId)
    .maybeSingle();
  if (existingErr) throw new Error(`booking invoice lookup: ${existingErr.message}`);
  if (existing) {
    console.log("[booking-invoice] invoice already exists for booking", bookingId);
    return;
  }

  const { data: bookingRow, error: bookingErr } = await admin
    .from("bookings")
    .select(
      "id, location_id, customer_id, scheduled_at, notes, buyer_agreed_at, visit_postcode, visit_address, visit_fee, service:services(name, category, vat_treatment), customer:customers(full_name, email), location:locations(name, address, organization:organizations!organization_id(id, name, phone, logo_url, primary_color, vat_registered, vat_number))",
    )
    .eq("id", bookingId)
    .maybeSingle();
  if (bookingErr) throw new Error(`booking lookup: ${bookingErr.message}`);

  type BookingRow = {
    id: string;
    location_id: string;
    customer_id: string;
    scheduled_at: string;
    notes: string | null;
    buyer_agreed_at: string | null;
    visit_postcode: string | null;
    visit_address: string | null;
    visit_fee: number | null;
    service: { name: string; category: string; vat_treatment: string | null } | null;
    customer: { full_name: string | null; email: string | null } | null;
    location: {
      name: string;
      address: string | null;
      organization: {
        id: string;
        name: string;
        phone: string | null;
        logo_url: string | null;
        primary_color: string | null;
        vat_registered: boolean | null;
        vat_number: string | null;
      } | null;
    } | null;
  };
  const booking = bookingRow as unknown as BookingRow | null;
  if (!booking) {
    console.error("[booking-invoice] booking not found", bookingId);
    return;
  }

  const customerEmail = booking.customer?.email ?? null;
  if (!customerEmail) {
    console.error("[booking-invoice] customer has no email", bookingId);
    // Still create the invoice so the garage has the record; just skip email.
  }

  // UK GBP, gross-of-VAT. Stripe collected the total at checkout, so we
  // back-calculate the net (subtotal) at the line's VAT rate. Rate 0 when the
  // org isn't VAT-registered or the service is zero/exempt/outside-scope
  // (e.g. the MOT fee) — then subtotal == total and no VAT line applies.
  const total = Math.round(amountPence) / 100;
  const bookedTreatment = booking.service?.vat_treatment;
  const vatRegistered = booking.location?.organization?.vat_registered !== false;
  const vatRate = vatRegistered
    ? vatRateFor(isVatTreatment(bookedTreatment) ? bookedTreatment : "standard")
    : 0;
  const subtotal = +(total / (1 + vatRate / 100)).toFixed(2);
  const vatAmount = +(total - subtotal).toFixed(2);

  // Take the next branch-prefixed invoice number atomically (see #451
  // migration — the old count-based scheme raced and reused numbers).
  const allocated = await nextDocumentNumber(admin, booking.location_id, "invoice");
  if ("error" in allocated) {
    throw new Error(`booking invoice number: ${allocated.error}`);
  }
  const invoiceNumber = allocated.number;
  const today = new Date();

  const { data: invoice, error: insertErr } = await admin
    .from("invoices")
    .insert({
      location_id: booking.location_id,
      customer_id: booking.customer_id,
      job_id: null,
      booking_id: booking.id,
      invoice_number: invoiceNumber,
      subtotal,
      vat_rate: vatRate,
      vat_amount: vatAmount,
      total,
      issued_at: today.toISOString().split("T")[0],
      due_at: today.toISOString().split("T")[0],
      status: "paid",
      paid_at: new Date().toISOString(),
      stripe_paid_at: new Date().toISOString(),
      stripe_paid_amount_pence: amountPence,
      stripe_payment_intent_id: stripePaymentIntentId,
      stripe_checkout_session_id: stripeCheckoutSessionId,
    })
    .select("id")
    .single();

  if (insertErr || !invoice) {
    throw new Error(`booking invoice not saved: ${insertErr?.message}`);
  }

  console.log("[booking-invoice] invoice created", {
    invoiceId: invoice.id,
    invoiceNumber,
    bookingId,
  });

  if (!customerEmail) return;

  const org = booking.location?.organization;
  const garageName = org?.name ?? booking.location?.name ?? "the garage";
  const locationName = booking.location?.name ?? null;
  const locationAddress = booking.location?.address ?? null;
  const where = garageLabel({ orgName: garageName, locationName });
  const dateStr = new Date(booking.scheduled_at).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
  const serviceName = booking.service?.name ?? "Service";

  const visitTo = visitAddressLine(booking);
  const visitNote = visitTo && `We'll come to the car at: ${visitTo}.`;
  const termsNote = booking.buyer_agreed_at && buyerTermsNote(!!visitTo);

  const html = buildInvoiceHtml({
    invoiceNumber,
    issuedAt: today.toISOString().split("T")[0],
    dueAt: today.toISOString().split("T")[0],
    garageName,
    locationName,
    garageAddress: locationAddress,
    garagePhone: org?.phone ?? null,
    garageEmail: null,
    vatNumber: org?.vat_registered !== false ? org?.vat_number ?? null : null,
    logoUrl: org?.logo_url ?? null,
    brandColor: org?.primary_color ?? "#22c55e",
    customerName: booking.customer?.full_name ?? "Customer",
    items: bookingInvoiceLines({
      service: `${serviceName} — appointment on ${dateStr}`,
      subtotal,
      vatRate,
      visitPostcode: booking.visit_postcode,
      visitFee: booking.visit_fee,
    }).map((l) => ({ description: l.description, type: booking.service?.category ?? "service", quantity: 1, unit_price: l.net })),
    subtotal,
    vatRate,
    vatAmount,
    total,
    amountPaid: total,
    notes: [booking.notes, visitNote, termsNote].filter(Boolean).join("\n\n") || null,
    payUrl: null,
  });

  const fmt = (n: number) =>
    new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

  await sendEmail({
    to: customerEmail,
    organizationId: booking.location?.organization?.id,
    locationId: booking.location_id,
    subject: `Receipt ${invoiceNumber} from ${where} — ${fmt(total)} paid`,
    text: `Receipt ${invoiceNumber} from ${where}. Total paid: ${fmt(total)}. Service: ${serviceName} on ${dateStr}. Thanks for your booking.${[visitNote, termsNote].filter(Boolean).map((n) => ` ${n}`).join("")}`,
    html,
  });

  // Push invoice + payment to the org's accounting provider (best-effort).
  try {
    const externalInvoiceId = await pushInvoiceToAccounting(invoice.id);
    if (externalInvoiceId) {
      await pushPaymentToAccounting({
        invoiceId: invoice.id,
        amountPence,
        paymentDate: new Date().toISOString(),
        reference: stripePaymentIntentId ?? `Booking ${bookingId.slice(0, 8)}`,
      });
    }
  } catch (err) {
    console.error("[booking-invoice] accounting sync failed", err);
  }
}
