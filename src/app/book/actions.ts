"use server";

import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail, tenantPortalUrl } from "@/lib/email";
import { sendSms } from "@/lib/sms";
import { garageLabel, garageLocationBlock, garageLocationInline } from "@/lib/garage-identity";
import { normalizeRegistration, validateRegistration } from "@/lib/registration";
import { stripe, platformFeePence, tenantOrigin } from "@/lib/stripe";
import { effectiveFeePercent } from "@/lib/tenant-plans";
import { bayCapacityAt, visitSlotFree } from "@/lib/bay-availability";
import { readOnlineVisit } from "@/lib/visit-fee";
import { checkoutLines, visitAddressLine, visitFeeNote } from "@/lib/visits";
import {
  parseWeeklyHours,
  checkDateTimeWithinHours,
  formatWeeklySummary,
  formatDayHours,
  type SpecialHours,
  ukInstant,
} from "@/lib/business-hours";
import { verifyQuoteAccess } from "@/lib/quote-links";
import { markDeferredRecovered } from "@/lib/deferred-followup";
import { markTyreRecConverted } from "@/lib/tyre-care-links";
import { logAudit } from "@/lib/audit";
import { enforceRateLimit, tooManyAttemptsError } from "@/lib/rate-limit";
import { sameEmail, customerBelongsToUser, bookingUpdatesForExistingCustomer } from "@/lib/customer-linking";
import { createStaffNotification } from "@/lib/staff-notifications";
import { findOrAddBuyersCar } from "@/lib/vehicle-owner";
import { buyerTermsNote, hasBuyerAgreed } from "@/lib/pre-purchase";
import {
  getCustomerPlanState,
  evaluateCoverage,
  reserveCoverage,
  computeMemberDiscount,
} from "@/lib/service-plans";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type WidgetBookingResult =
  | { error: string }
  | { success: true; paymentUrl?: string };

export async function submitWidgetBooking(
  formData: FormData,
): Promise<WidgetBookingResult> {
  const headersList = await headers();
  const slug = headersList.get("x-tenant-slug");
  if (!slug) return { error: "Garage not found." };

  const admin = createAdminClient();

  // The subdomain resolves to the organisation; the widget books into a branch.
  // Use the requested branch (a later picker passes locationId) else the primary.
  type OrgFields = {
    id: string;
    name: string;
    phone: string | null;
    primary_color: string;
    stripe_account_id: string | null;
    stripe_charges_enabled: boolean | null;
    no_show_fee_pence: number | null;
    tenant_plan: string | null;
    tenant_subscription_status: string | null;
    tenant_current_period_end: string | null;
    tenant_trial_end: string | null;
  };
  const { data: org } = (await admin
    .from("organizations")
    .select(
      "id, name, phone, primary_color, stripe_account_id, stripe_charges_enabled, no_show_fee_pence, tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end, locations:locations!organization_id(id, name, slug, address, business_hours)",
    )
    .eq("slug", slug)
    .maybeSingle()) as {
    data:
      | (OrgFields & {
          locations:
            | { id: string; name: string; slug: string; address: string | null; business_hours: unknown }[]
            | null;
        })
      | null;
  };
  if (!org || !org.locations || org.locations.length === 0) return { error: "Garage not found." };

  const requestedBranchId = (formData.get("locationId") as string | null) ?? null;
  const branch = org.locations.find((l) => l.id === requestedBranchId) ?? org.locations[0];
  // Re-shaped to the old `location` object so the downstream booking/payment
  // code is unchanged; `location.id` is the chosen branch. `org` satisfies
  // OrgFields (the extra `locations` key is harmless at runtime).
  const location = { id: branch.id, name: branch.name, address: branch.address, organization: org as OrgFields };

  const fullName = (formData.get("fullName") as string | null)?.trim();
  const email = (formData.get("email") as string | null)?.trim().toLowerCase();
  const phone = (formData.get("phone") as string | null)?.trim() || null;
  const regInput = (formData.get("registration") as string | null)?.trim() || null;
  const serviceIdInput = (formData.get("serviceId") as string | null)?.trim() || null;
  const scheduledAt = (formData.get("scheduledAt") as string | null)?.trim();
  const notes = (formData.get("notes") as string | null)?.trim() || null;
  const marketingConsent = formData.get("marketingConsent") === "on";
  const fromQuoteSlug = (formData.get("fromQuoteSlug") as string | null)?.trim() || null;
  const fromQuoteToken = (formData.get("fromQuoteToken") as string | null)?.trim() || null;
  const fromDeferredToken = (formData.get("fromDeferredToken") as string | null)?.trim() || null;
  const fromTyreCareToken = (formData.get("fromTyreCareToken") as string | null)?.trim() || null;

  if (!fullName) return { error: "Name is required." };
  if (!email || !EMAIL_RE.test(email)) return { error: "A valid email is required." };
  if (!scheduledAt) return { error: "Preferred date and time is required." };
  if (!serviceIdInput) return { error: "Please choose an appointment type." };

  // Anonymous endpoint: each submission sends an email and SMS and takes a
  // slot, so cap submissions per IP (AI Scan alert #37).
  const submitLimit = await enforceRateLimit("booking");
  if (!submitLimit.ok) return tooManyAttemptsError(submitLimit.retryAfter);

  // Reject requests outside opening hours up front — a closed date (per-day
  // hours plus any special/holiday override) or an out-of-hours time on an open
  // date. scheduledAt is the customer's naive local datetime, so the minute
  // comparison is done on the raw string, not a Date.
  const weekly = parseWeeklyHours(branch.business_hours);
  const requestedDateKey = scheduledAt.slice(0, 10);
  const { data: specialRow } = await admin
    .from("location_special_hours")
    .select("date, is_closed, open_minute, close_minute")
    .eq("location_id", branch.id)
    .eq("date", requestedDateKey)
    .maybeSingle();
  const exceptions: SpecialHours[] = specialRow
    ? [
        {
          date: (specialRow as { date: string }).date,
          isClosed: (specialRow as { is_closed: boolean }).is_closed,
          openMinute: (specialRow as { open_minute: number | null }).open_minute,
          closeMinute: (specialRow as { close_minute: number | null }).close_minute,
        },
      ]
    : [];
  const hoursCheck = checkDateTimeWithinHours(weekly, exceptions, scheduledAt);
  if (hoursCheck.status === "closed_day") {
    return {
      error: `${branch.name} is closed then. Our hours: ${formatWeeklySummary(weekly)} — please pick another time.`,
    };
  }
  if (hoursCheck.status === "outside_hours") {
    return {
      error: `${branch.name} is closed at that time — open ${formatDayHours(hoursCheck.hours!)} that day. Please pick another time.`,
    };
  }

  // Look up the service for type label + price.
  const { data: service } = await admin
    .from("services")
    .select("id, name, category, price, duration_minutes, pre_purchase")
    .eq("id", serviceIdInput)
    .eq("location_id", location.id)
    .maybeSingle();
  if (!service) return { error: "Selected service is no longer available." };
  // The car is one they want to buy, so it must not go on file as theirs.
  const forBuyer: boolean = service.pre_purchase;
  if (forBuyer && !regInput) return { error: "Enter the registration of the car you want inspected." };
  if (forBuyer && !hasBuyerAgreed(formData)) return { error: "Please tick both boxes to book an inspection." };
  const durationMinutes = service.duration_minutes || 60;

  // A mechanic may be going to the car instead, which takes no bay.
  const inspectAt = forBuyer ? await readOnlineVisit(admin, location.id, formData) : { visit: null, atOnce: 0 };
  if ("error" in inspectAt) return inspectAt;
  const { visit } = inspectAt;
  // Capacity guard — refuse if all bays at this location are already
  // occupied for the requested window. Locations with zero bays defined
  // pass through (they're not using bay-based capacity).
  const slot = { locationId: location.id, scheduledAt: ukInstant(scheduledAt).toISOString(), durationMinutes };
  if (visit) {
    if (!(await visitSlotFree({ ...slot, travelMinutes: visit.visit_travel_minutes, atOnce: inspectAt.atOnce }))) {
      return { error: "We're already out on a visit then. Please pick another time." };
    }
  } else {
    const capacity = await bayCapacityAt(slot);
    if (!capacity.available) {
      return {
        error: `That time slot is fully booked (${capacity.occupiedBays}/${capacity.totalBays} bays busy). Please pick another time.`,
      };
    }
  }

  // Validate registration if provided
  let registration: string | null = null;
  if (regInput) {
    const regError = validateRegistration(regInput);
    if (regError) return { error: regError };
    registration = normalizeRegistration(regInput);
  }

  // If the user is signed in, hook the customer record to their auth.users id,
  // but only when the account's own email IS the booking email. The form email
  // is unverified input: trusting it let anyone signed in claim another
  // person's customer record by typing their address (AI Scan alert #8).
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const linkUserId = user && sameEmail(user.email, email) ? user.id : null;

  // Find or create customer — one per ORG (matched across all branches).
  const { data: existingCustomer } = await admin
    .from("customers")
    .select("id, full_name, email, phone, user_id")
    .eq("organization_id", org.id)
    .eq("email", email)
    .maybeSingle();

  let customerId: string;

  if (existingCustomer) {
    customerId = existingCustomer.id;
    // Only the record's owner may add details to it (AI Scan alert #42). This
    // booking's own confirmation still goes to the number entered.
    const updates = bookingUpdatesForExistingCustomer(existingCustomer, { linkUserId, phone });
    if (Object.keys(updates).length > 0) {
      await admin.from("customers").update(updates).eq("id", customerId);
    }
  } else {
    const { data: newCustomer, error: custErr } = await admin
      .from("customers")
      .insert({
        organization_id: org.id,
        preferred_location_id: branch.id,
        full_name: fullName,
        email,
        phone,
        user_id: linkUserId,
        marketing_email_consent: marketingConsent,
        marketing_sms_consent: marketingConsent,
        consent_updated_at: marketingConsent ? new Date().toISOString() : null,
      })
      .select("id")
      .single();
    if (custErr) return { error: "Failed to create customer record." };
    customerId = newCustomer.id;
  }

  // Find or create vehicle — one per ORG (matched by registration org-wide).
  let vehicleId: string | null = null;
  if (registration && forBuyer) {
    vehicleId = (await findOrAddBuyersCar(admin, { organizationId: org.id, locationId: branch.id, registration })).id;
  } else if (registration) {
    const { data: existingVehicle } = await admin
      .from("vehicles")
      .select("id")
      .eq("organization_id", org.id)
      .eq("registration", registration)
      .maybeSingle();

    if (existingVehicle) {
      vehicleId = existingVehicle.id;
    } else {
      const { data: newVehicle } = await admin
        .from("vehicles")
        .insert({ organization_id: org.id, location_id: branch.id, customer_id: customerId, registration })
        .select("id")
        .single();
      if (newVehicle) vehicleId = newVehicle.id;
    }
  }

  // Service category (mot/service/repair/etc.) feeds the existing `type` enum
  // so dashboards keep working unchanged.
  const type = service.category || "service";

  // Plan coverage: included services are free for a funded member (funding gate),
  // an active-but-not-free member gets the plan discount, everyone else pays the
  // walk-in price. See docs/ai-garage-policy-build-spec.md §3.1.
  //
  // Only for the member themselves: the record was found by the typed email, so
  // a guest (or someone signed in as another account) entering a member's
  // address must not spend that member's included services or get their
  // discount (AI Scan alert #8). Members book covered work signed in.
  const bookerIsMember =
    linkUserId !== null && (!existingCustomer || customerBelongsToUser(existingCustomer, linkUserId));
  const servicePricePence = Math.round(Number(service.price ?? 0) * 100);
  const planState = bookerIsMember ? await getCustomerPlanState(admin, customerId, location.id) : null;
  const coverage = evaluateCoverage(planState, { id: service.id, pricePence: servicePricePence });
  let chargePence = servicePricePence;
  const coveredByPlan = coverage.kind === "covered";
  if (coverage.kind === "covered") {
    chargePence = 0;
  } else if (coverage.kind === "discount") {
    const discountPounds = computeMemberDiscount(Number(service.price ?? 0), coverage.config);
    chargePence = Math.max(0, servicePricePence - Math.round(discountPounds * 100));
  }

  // Create booking — payment_pending if we're about to redirect to Stripe,
  // scheduled otherwise.
  // While the call-out fee is still to be confirmed, there's nothing to take yet.
  const callOut = visit?.visit_fee ? { postcode: visit.visit_postcode, pence: Math.round(visit.visit_fee * 100) } : null;
  const totalPence = visit && visit.visit_fee === null ? 0 : chargePence + (callOut?.pence ?? 0);
  const willPayNow =
    !!location.organization.stripe_account_id &&
    !!location.organization.stripe_charges_enabled &&
    totalPence > 0;

  // Resolve the originating quote if the customer came in via the "Decline
  // & book separate" flow. The booking row carries from_quote_id so that
  // startBooking() can later seed the new job with the snapshot items.
  let fromQuoteId: string | null = null;
  if (fromQuoteSlug && fromQuoteToken) {
    const verify = await verifyQuoteAccess(fromQuoteSlug, fromQuoteToken, ["rebooked", "pending"]);
    if (verify.ok && verify.quote.location_id === location.id) {
      fromQuoteId = verify.quote.id;
    }
  }

  // Build insert payload — only include from_quote_id if the v2 column exists.
  // Try with it first; if Postgres rejects (column doesn't exist), retry without.
  const baseInsert: Record<string, unknown> = {
    location_id: location.id,
    customer_id: customerId,
    vehicle_id: vehicleId,
    service_id: service.id,
    scheduled_at: ukInstant(scheduledAt).toISOString(),
    duration_minutes: durationMinutes,
    type,
    notes,
    status: willPayNow ? "payment_pending" : "scheduled",
    covered_by_plan: coveredByPlan,
    plan_subscription_id: coveredByPlan && planState ? planState.subscriptionId : null,
    buyer_agreed_at: forBuyer ? new Date().toISOString() : null,
    ...visit,
  };

  let booking: { id: string } | null = null;
  let bookingErr: { message: string } | null = null;

  if (fromQuoteId) {
    const res = await admin
      .from("bookings")
      .insert({ ...baseInsert, from_quote_id: fromQuoteId })
      .select("id")
      .single();
    if (res.error?.message?.includes("from_quote_id")) {
      // Column doesn't exist yet — retry without it.
      const fallback = await admin.from("bookings").insert(baseInsert).select("id").single();
      booking = fallback.data;
      bookingErr = fallback.error;
    } else {
      booking = res.data;
      bookingErr = res.error;
    }
  } else {
    const res = await admin.from("bookings").insert(baseInsert).select("id").single();
    booking = res.data;
    bookingErr = res.error;
  }

  if (bookingErr || !booking) return { error: bookingErr?.message ?? "Failed to create booking." };

  // Deferred-work recovery attribution (#498): the customer arrived from a
  // follow-up message's "Book it in" link — mark the covered records
  // recovered by this booking. Best-effort; never blocks the booking.
  if (fromDeferredToken) {
    try {
      const recovered = await markDeferredRecovered(admin, fromDeferredToken, booking.id);
      if (recovered > 0) {
        await logAudit({
          organizationId: location.organization.id,
          action: "deferred.recovered",
          entityType: "booking",
          entityId: booking.id,
          metadata: { records: recovered, location_id: location.id },
        });
      }
    } catch (e) {
      console.error("[deferred] recovery attribution failed", e);
    }
  }

  // Tyre-care attribution (#596): the customer arrived from a recommendation
  // message's booking link. Best-effort; never blocks the booking.
  if (fromTyreCareToken) {
    try {
      const recommendationId = await markTyreRecConverted(admin, fromTyreCareToken, booking.id);
      if (recommendationId) {
        await logAudit({
          organizationId: location.organization.id,
          action: "tyre_care.converted",
          entityType: "tyre_recommendation",
          entityId: recommendationId,
          metadata: { booking_id: booking.id, location_id: location.id },
        });
      }
    } catch (e) {
      console.error("[tyre-care] conversion attribution failed", e);
    }
  }

  // Reserve the included-service allowance against this booking (released on
  // cancel/no-show, consumed when the £0 invoice is raised).
  if (coveredByPlan && planState) {
    await reserveCoverage(admin, planState, { id: service.id, pricePence: servicePricePence }, booking.id);
  }

  // If the booking was rebooked from a quote, drop an in-app notification
  // for the location's staff so the mechanic sees the trail from quote → booking.
  if (fromQuoteId) {
    const { data: quoteRow } = await admin
      .from("quotes")
      .select("created_by, job_id, total")
      .eq("id", fromQuoteId)
      .maybeSingle();
    type QuoteRow = { created_by: string | null; job_id: string; total: number };
    const qrow = quoteRow as QuoteRow | null;
    const totalFmt = qrow ? new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(qrow.total) : "";
    void createStaffNotification({
      userId: qrow?.created_by ?? null,
      locationId: location.id,
      organizationId: location.organization.id,
      kind: "quote.rebooked",
      title: `Quote → new booking from ${fullName}`,
      body: `${registration ?? "vehicle"} · ${totalFmt} · ${ukInstant(scheduledAt).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`,
      href: `/staff/bookings/${booking.id}`,
      entityType: "booking",
      entityId: booking.id,
    });
  }

  const garageName = location.organization.name;
  const garagePhone = location.organization.phone;
  // Name the branch (+ address) in the customer's confirmation so they know
  // which site to attend, not just the org/brand.
  const identity = { orgName: garageName, locationName: location.name, address: location.address, visit: visit && visitAddressLine(visit) };
  const where = garageLabel(identity);
  const at = visit ? "with" : "at";
  const whereInline = garageLocationInline(identity);
  const typeLabel = service.name;
  const dateStr = ukInstant(scheduledAt).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
  const firstName = fullName.split(" ")[0];

  // Stripe Checkout when there's an amount to charge and the garage is connected.
  if (willPayNow) {
    const amountPence = totalPence;
    try {
      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          customer_email: email,
          line_items: checkoutLines({ name: `${service.name} — ${where}`, description: `Appointment on ${dateStr}${registration ? ` for ${registration}` : ""}`, pence: chargePence }, callOut),
          payment_intent_data: {
            application_fee_amount: platformFeePence(amountPence, effectiveFeePercent(location.organization)),
            metadata: { booking_id: booking.id },
            receipt_email: email,
          },
          metadata: { booking_id: booking.id },
          success_url: `${tenantOrigin(slug)}/book/${booking.id}/paid?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${tenantOrigin(slug)}/book/${booking.id}/cancelled`,
        },
        { stripeAccount: location.organization.stripe_account_id! },
      );

      await admin
        .from("bookings")
        .update({ stripe_checkout_session_id: session.id })
        .eq("id", booking.id);

      if (!session.url) {
        return { error: "Stripe did not return a checkout URL." };
      }
      return { success: true, paymentUrl: session.url };
    } catch (err) {
      console.error("[book] checkout session create failed", err);
      // Don't strand a booking row marked payment_pending — flip it back to
      // scheduled and surface the failure so the customer can try again.
      await admin
        .from("bookings")
        .update({ status: "scheduled" })
        .eq("id", booking.id);
      return {
        error: "Couldn't start the payment session. Your appointment is requested but not yet paid — please contact the garage.",
      };
    }
  }

  // No payment path — fire confirmation comms as before. Self-serve manage link
  // (reschedule/cancel in the portal) replaces "reply to this email".
  const manageUrl = tenantPortalUrl(slug);
  const confirmText = `Hi ${firstName},\n\nYour ${typeLabel} appointment${registration ? ` for ${registration}` : ""} ${at} ${where} is confirmed for ${dateStr}.\n\nLocation:\n${garageLocationBlock(identity)}\n\nNeed to reschedule or cancel? Manage your booking online below.${garagePhone ? `\nOr call us on ${garagePhone}.` : ""}${visit ? `\n\n${visitFeeNote(visit.visit_fee)}` : ""}${forBuyer ? `\n\n${buyerTermsNote(!!visit)}` : ""}\n\nSee you then!\n${garageName}`;

  await sendEmail({
    to: email,
    subject: `Booking confirmed — ${typeLabel} ${at} ${where}`,
    text: confirmText,
    cta: { url: manageUrl, label: "Manage booking" },
  });
  if (phone) {
    // The number is unverified, so cap confirmations per destination across
    // all IPs (AI Scan alert #37). Over the cap the booking and email still
    // go through; only the text is skipped.
    const smsKey = phone.replace(/\D/g, "");
    const smsLimit = smsKey
      ? await enforceRateLimit("bookingSms", smsKey, { scope: "global" })
      : ({ ok: false, retryAfter: 0 } as const);
    if (smsLimit.ok) {
      await sendSms({
        to: phone,
        body: `Hi ${firstName}, your ${typeLabel} ${at} ${whereInline} on ${dateStr} is confirmed. Reschedule or cancel: ${manageUrl}`,
      });
    } else {
      console.warn("[book] confirmation SMS skipped: per-number limit reached or no valid number", { bookingId: booking.id });
    }
  }

  // Notify staff (org owners/admins)
  const { data: orgUsers } = await admin
    .from("org_users")
    .select("user_id")
    .eq("organization_id", location.organization.id);

  for (const { user_id } of orgUsers ?? []) {
    const { data } = await admin.auth.admin.getUserById(user_id);
    if (data.user?.email) {
      await sendEmail({
        to: data.user.email,
        subject: `New booking — ${typeLabel} from ${fullName}`,
        text: `New booking via the widget:\n\nCustomer: ${fullName} (${email}${phone ? `, ${phone}` : ""})\nType: ${typeLabel}\nPreferred: ${dateStr}${registration ? `\nVehicle: ${registration}${forBuyer ? " (they want to buy it)" : ""}` : ""}${visit ? `\nVisit to: ${visitAddressLine(visit)}\n${visit.visit_fee === null ? "The call-out fee couldn't be worked out. Set it on the booking." : visitFeeNote(visit.visit_fee)}` : ""}${notes ? `\nNotes: ${notes}` : ""}\n\nLog in to view the booking in the staff portal.`,
      });
    }
  }

  // No-show defence: when the org sets a fee and the booking wasn't prepaid,
  // offer a card-save step (Stripe Checkout in setup mode on the connected
  // account). The booking is confirmed either way — abandoning the card step
  // never voids the appointment; charging the fee is a manual staff decision.
  // Not for a visit: the call-out fee covers a wasted one.
  const noShowFeePence = Number(location.organization.no_show_fee_pence ?? 0);
  if (
    !visit &&
    noShowFeePence > 0 &&
    location.organization.stripe_account_id &&
    location.organization.stripe_charges_enabled
  ) {
    const feeFmt = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(
      noShowFeePence / 100,
    );
    try {
      const session = await stripe.checkout.sessions.create(
        {
          mode: "setup",
          customer_creation: "always",
          customer_email: email,
          currency: "gbp",
          metadata: { kind: "no_show_card", booking_id: booking.id },
          custom_text: {
            submit: {
              message: `No payment is taken now. Your card is only charged the ${feeFmt} no-show fee if you miss your appointment without telling ${garageName}.`,
            },
          },
          success_url: `${tenantOrigin(slug)}/book/${booking.id}/card-saved`,
          cancel_url: `${tenantOrigin(slug)}/book/${booking.id}/card-saved?skipped=1`,
        },
        { stripeAccount: location.organization.stripe_account_id },
      );
      if (session.url) {
        await admin
          .from("bookings")
          .update({ stripe_checkout_session_id: session.id })
          .eq("id", booking.id);
        return { success: true, paymentUrl: session.url };
      }
    } catch (err) {
      // Card-on-file is best effort — never fail a confirmed booking over it.
      console.error("[book] no-show setup session failed", err);
    }
  }

  return { success: true };
}
