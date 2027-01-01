import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail, tenantPortalUrl } from "@/lib/email";
import { sendSms } from "@/lib/sms";
import { onlinePaymentToRefund } from "@/lib/booking-refund";
import { garageLabel, garageLocationBlock, garageLocationInline } from "@/lib/garage-identity";
import { notifyGarage } from "@/lib/notify-garage";
import { buyerTermsNote } from "@/lib/pre-purchase";
import { poundsText, visitAddressLine, visitFeeNote } from "@/lib/visits";

// What the customer and the garage are told about a booking. Both read the
// saved booking, so every way of making or changing one says the same thing.
// Neither throws. Call them inside after().

type Row = {
  type: string;
  status: string;
  scheduled_at: string;
  notes: string | null;
  paid_at: string | null;
  paid_amount_pence: number | null;
  covered_by_plan: boolean | null;
  buyer_agreed_at: string | null;
  visit_postcode: string | null;
  visit_address: string | null;
  visit_fee: number | null;
  location_id: string;
  service: { name: string } | null;
  customer: { full_name: string | null; email: string | null; phone: string | null } | null;
  vehicle: { registration: string | null } | null;
  location: {
    name: string;
    address: string | null;
    organization: { id: string; slug: string; name: string; phone: string | null } | null;
  } | null;
};

async function load(bookingId: string) {
  const { data, error } = await createAdminClient()
    .from("bookings")
    .select(
      "type, status, scheduled_at, notes, paid_at, paid_amount_pence, covered_by_plan, buyer_agreed_at, visit_postcode, visit_address, visit_fee, location_id, service:services(name), customer:customers(full_name, email, phone), vehicle:vehicles(registration), location:locations(name, address, organization:organizations!organization_id(id, slug, name, phone))",
    )
    .eq("id", bookingId)
    .maybeSingle();
  const b = data as unknown as Row | null;
  const org = b?.location?.organization;
  if (!b || !org) {
    console.error("[booking-messages] booking not loaded", { bookingId, error });
    return null;
  }
  const visit = visitAddressLine(b);
  const identity = { orgName: org.name, locationName: b.location!.name, address: b.location!.address, visit };
  return {
    b,
    org,
    visit,
    identity,
    where: garageLabel(identity),
    at: visit ? "with" : "at",
    what: b.service?.name ?? (b.type === "mot" ? "MOT" : b.type.charAt(0).toUpperCase() + b.type.slice(1)),
    when: new Date(b.scheduled_at).toLocaleString("en-GB", {
      timeZone: "Europe/London",
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    }),
  };
}

/** Email the customer, and text them too when the booking was cancelled or moved. */
export async function tellCustomer(bookingId: string, change: "confirmed" | "cancelled" | "moved"): Promise<void> {
  try {
    const m = await load(bookingId);
    if (!m?.b.customer) return;
    const { b, org, identity, where, at, what, when } = m;
    const { full_name, email, phone } = b.customer!;
    const hi = `Hi ${full_name?.split(" ")[0] || "there"},`;
    const refund = change === "cancelled" ? await onlinePaymentToRefund(createAdminClient(), bookingId) : null;
    const reg = b.vehicle?.registration ? ` for ${b.vehicle.registration}` : "";
    const call = org.phone ? `\n\nCall us on ${org.phone}.` : "";

    const messages = {
      confirmed: {
        subject: `Booking confirmed — ${what} ${at} ${where}`,
        text: `Your ${what} appointment${reg} ${at} ${where} is confirmed for ${when}.\n\nLocation:\n${garageLocationBlock(identity)}\n\nNeed to reschedule or cancel? Manage your booking online below.${org.phone ? `\nOr call us on ${org.phone}.` : ""}${m.visit ? `\n\n${visitFeeNote(b.visit_fee)}` : ""}${b.buyer_agreed_at ? `\n\n${buyerTermsNote(!!m.visit)}` : ""}\n\nSee you then!`,
        sms: null,
      },
      cancelled: {
        subject: `Appointment cancelled — ${what} ${at} ${where}`,
        text: `Your ${what} appointment${reg} on ${when} ${at} ${where} has been cancelled.${refund ? `\n\nYou paid ${refund.amount} online, so a refund is due. ${org.name} will arrange it.${refund.invoiceId ? `\nYour invoice: ${tenantPortalUrl(org.slug, `/invoice/${refund.invoiceId}`)}` : ""}` : ""}\n\nIf you'd like to rebook, please contact us.${call}\n\nThank you,`,
        sms: `your ${what} ${at} ${garageLocationInline(identity)} on ${when} has been cancelled.${refund ? ` Your refund of ${refund.amount} is due from us.` : ""} Contact us to rebook.`,
      },
      moved: {
        subject: `Appointment rescheduled — ${what} ${at} ${where}`,
        text: `Your ${what} appointment${reg} ${at} ${garageLocationInline(identity)} has been rescheduled to ${when}.\n\nIf you need to make further changes, please contact us.${call}\n\nSee you then!`,
        sms: `your ${what} ${at} ${garageLocationInline(identity)} has been rescheduled to ${when}.${org.phone ? ` Questions? Call ${org.phone}.` : ""}`,
      },
    }[change];

    await Promise.all([
      email &&
        sendEmail({
          to: email,
          organizationId: org.id,
          locationId: m.b.location_id,
          subject: messages.subject,
          text: `${hi}\n\n${messages.text}\n${org.name}`,
          ...(change === "confirmed" ? { cta: { url: tenantPortalUrl(org.slug), label: "Manage booking" } } : {}),
        }),
      phone && messages.sms && sendSms({ organizationId: org.id, to: phone, body: `${hi} ${messages.sms}` }),
    ]);
  } catch (err) {
    console.error("[booking-messages] customer not told", { bookingId, change, err });
  }
}

/**
 * Email the managers and ring the branch's bell about something the customer did.
 * `typedPhone` is the number on the booking form, shown when the record has another.
 */
export async function tellGarage(
  bookingId: string,
  event: "new" | "cancelled" | "moved" | "asks_time",
  typedPhone?: string | null,
): Promise<void> {
  try {
    const m = await load(bookingId);
    if (!m) return;
    const { b, org, what, when, where } = m;
    const who = b.customer?.full_name ?? "A customer";
    const paid = b.paid_at ? poundsText((b.paid_amount_pence ?? 0) / 100) : null;
    const refund = event === "cancelled" ? await onlinePaymentToRefund(createAdminClient(), bookingId) : null;
    const link = tenantPortalUrl(org.slug, `/staff/bookings/${bookingId}`);

    const { kind, subject, text } = {
      new: {
        kind: "booking.new" as const,
        subject: `New booking — ${what} from ${who}`,
        text: [
          `New online booking at ${where}:\n`,
          `Customer: ${who} (${[b.customer?.email, b.customer?.phone].filter(Boolean).join(", ") || "no contact details"})`,
          typedPhone && typedPhone !== b.customer?.phone && `Phone given with this booking: ${typedPhone}`,
          `Type: ${what}`,
          `When: ${when}`,
          b.vehicle?.registration && `Vehicle: ${b.vehicle.registration}${b.buyer_agreed_at ? " (they want to buy it)" : ""}`,
          m.visit && `Visit to: ${m.visit}`,
          m.visit && (b.visit_fee === null ? "The call-out fee couldn't be worked out. Set it on the booking." : visitFeeNote(b.visit_fee)),
          paid ? `Paid online: ${paid}` : b.covered_by_plan && "Covered by their plan",
          b.notes && `Notes: ${b.notes}`,
        ]
          .filter(Boolean)
          .join("\n"),
      },
      cancelled: {
        kind: "booking.cancelled" as const,
        subject: `Booking cancelled by customer — ${what} from ${who}`,
        text: `${who} has cancelled their ${what} appointment on ${when} at ${where}.${refund ? `\n\nThey paid ${refund.amount} online, so a refund is due. Refund it here: ${refund.invoiceId ? tenantPortalUrl(org.slug, `/staff/invoices/${refund.invoiceId}`) : link}` : ""}`,
      },
      moved: {
        kind: "booking.moved" as const,
        subject: `Booking rescheduled by customer — ${what} from ${who}`,
        text: `${who} has rescheduled their ${what} at ${where} to ${when}.`,
      },
      asks_time: {
        kind: "booking.time_requested" as const,
        subject: `${who} needs a different time — ${what}`,
        text: `${who} can't make their ${what} appointment on ${when} at ${where} and asked for a different time. Contact them to agree a new one.${[b.customer?.phone, b.customer?.email].filter(Boolean).map((c) => `\n${c}`).join("")}`,
      },
    }[event];

    await notifyGarage({
      to: "managers",
      userId: null,
      locationId: b.location_id,
      organizationId: org.id,
      kind,
      subject,
      text: `${text}\n\nOpen the booking: ${link}`,
      body: [b.vehicle?.registration, when, event === "new" && paid && `${paid} paid`, refund && `${refund.amount} to refund`].filter(Boolean).join(" · "),
      href: `/staff/bookings/${bookingId}`,
      entityType: "booking",
      entityId: bookingId,
    });
  } catch (err) {
    console.error("[booking-messages] garage not told", { bookingId, event, err });
  }
}
