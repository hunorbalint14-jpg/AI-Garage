"use server";

import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentTenant } from "@/lib/tenant-data";
import { customerBelongsToUser } from "@/lib/customer-linking";
import { sendEmail } from "@/lib/email";
import { sendSms } from "@/lib/sms";
import { tellGarage } from "@/lib/booking-messages";
import { stripe, platformFeePence, tenantOrigin } from "@/lib/stripe";
import { effectiveFeePercent } from "@/lib/tenant-plans";
import { bayCapacityAt, bookSlot, visitSlotFree } from "@/lib/bay-availability";
import { readOnlineVisit } from "@/lib/visit-fee";
import { checkoutLines, visitAddressLine, visitFeeNote } from "@/lib/visits";
import { checkLocationHoursAt } from "@/lib/location-hours-check";
import { normalizeRegistration, validateRegistration } from "@/lib/registration";
import { findOrAddBuyersCar } from "@/lib/vehicle-owner";
import { buyerTermsNote, hasBuyerAgreed } from "@/lib/pre-purchase";
import {
  getCustomerPlanState,
  evaluateCoverage,
  reserveCoverage,
  computeMemberDiscount,
} from "@/lib/service-plans";
import { bookingTimeError, ukInstant } from "@/lib/business-hours";

export type BookingRequestResult =
  | { error: string }
  | { success: true; paymentUrl?: string };

export async function requestBooking(formData: FormData): Promise<BookingRequestResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated." };

  const tenant = await getCurrentTenant();
  if (!tenant) return { error: "Garage not found." };

  const admin = createAdminClient();

  const { data: locationRow } = await admin
    .from("locations")
    .select(
      "id, name, organization:organizations!organization_id(id, name, phone, stripe_account_id, stripe_charges_enabled, tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end)",
    )
    .eq("id", tenant.location.id)
    .maybeSingle();

  const location = locationRow as {
    id: string;
    name: string;
    organization: {
      id: string;
      name: string;
      phone: string | null;
      stripe_account_id: string | null;
      stripe_charges_enabled: boolean | null;
      tenant_plan: string | null;
      tenant_subscription_status: string | null;
      tenant_current_period_end: string | null;
      tenant_trial_end: string | null;
    } | null;
  } | null;
  if (!location) return { error: "Location not found." };
  if (!location.organization) return { error: "Garage not found." };

  // Customers are org-scoped (registered once per org); resolve by organization,
  // not by the branch the booking is being made at.
  let { data: customer } = await admin
    .from("customers")
    .select("id, full_name, email, phone")
    .eq("organization_id", location.organization.id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!customer) {
    // Fallback: match by email and link the user_id, but never re-link a
    // record that already belongs to a DIFFERENT account (e.g. staff changed
    // its email); that would hand this user someone else's invoices, quotes
    // and vehicles (AI Scan alert #38). Same rule as portal-auth.
    const { data: byEmail } = await admin
      .from("customers")
      .select("id, full_name, email, phone, user_id")
      .eq("organization_id", location.organization.id)
      .eq("email", user.email ?? "")
      .maybeSingle();
    if (!byEmail || !customerBelongsToUser(byEmail as { user_id: string | null }, user.id)) {
      return { error: "Customer record not found." };
    }
    if (!byEmail.user_id) {
      await admin.from("customers").update({ user_id: user.id }).eq("id", byEmail.id);
    }
    customer = byEmail;
  }

  const cust = customer as { id: string; full_name: string | null; email: string | null; phone: string | null };

  let vehicleId = (formData.get("vehicleId") as string | null)?.trim() || null;
  const serviceIdInput = (formData.get("serviceId") as string | null)?.trim() || null;
  const scheduledAt = (formData.get("scheduledAt") as string | null)?.trim();
  const notes = (formData.get("notes") as string | null)?.trim() || null;

  if (!scheduledAt) return { error: "Preferred date and time is required." };
  if (!serviceIdInput) return { error: "Please choose an appointment type." };
  const timeError = bookingTimeError(scheduledAt);
  if (timeError) return { error: timeError };

  // The vehicle must be one of this customer's own: the picker only lists
  // those, but a server action accepts any id. Without this check a customer
  // could attach another customer's (or tenant's) vehicle to their booking
  // and read its registration back through the booking (AI Scan alert #31).
  if (vehicleId) {
    const { data: ownVehicle } = await admin
      .from("vehicles")
      .select("id")
      .eq("id", vehicleId)
      .eq("customer_id", cust.id)
      .eq("organization_id", location.organization.id)
      .maybeSingle();
    if (!ownVehicle) return { error: "Selected vehicle not found." };
  }

  // Org-scoped customers can book at any branch in the org. Validate the chosen
  // branch (the form's locationId) against the org's locations; fall back to the
  // landing branch when absent/invalid.
  const requestedBranchId = (formData.get("locationId") as string | null)?.trim() || null;
  const { data: branchData } = await admin
    .from("locations")
    .select("id, name")
    .eq("organization_id", location.organization.id);
  const branches = (branchData ?? []) as { id: string; name: string }[];
  const branch = branches.find((b) => b.id === requestedBranchId) ?? null;
  const branchId = branch?.id ?? location.id;
  const branchName = branch?.name ?? location.name;

  // Same guard as the public widget: refuse a closed date or an out-of-hours
  // time at the chosen branch.
  const hoursCheck = await checkLocationHoursAt(admin, branchId, branchName, scheduledAt);
  if (hoursCheck.message) return { error: hoursCheck.message };

  const { data: service } = await admin
    .from("services")
    .select("id, name, category, price, duration_minutes, pre_purchase")
    .eq("id", serviceIdInput)
    .eq("location_id", branchId)
    .maybeSingle();
  if (!service) return { error: "Selected service is no longer available." };
  const forBuyer: boolean = service.pre_purchase;
  const buyersCar = normalizeRegistration((formData.get("registration") as string | null) ?? "");
  if (forBuyer) {
    const regError = validateRegistration(buyersCar);
    if (regError) return { error: regError };
    if (!hasBuyerAgreed(formData)) return { error: "Please tick both boxes to book an inspection." };
  }
  const durationMinutes = service.duration_minutes || 60;

  // A mechanic may be going to the car instead, which takes no bay.
  const inspectAt = forBuyer ? await readOnlineVisit(admin, branchId, formData) : { visit: null, atOnce: 0 };
  if ("error" in inspectAt) return inspectAt;
  const { visit } = inspectAt;
  const slot = { locationId: branchId, scheduledAt: ukInstant(scheduledAt).toISOString(), durationMinutes };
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

  // A car they want to buy, so it must not go on file as theirs.
  if (forBuyer) {
    const car = await findOrAddBuyersCar(admin, { organizationId: location.organization.id, locationId: branchId, registration: buyersCar });
    vehicleId = car.id;
  }

  const type = service.category || "service";

  // Plan coverage (funding gate) — same rules as the public widget.
  const servicePricePence = Math.round(Number(service.price ?? 0) * 100);
  const planState = await getCustomerPlanState(admin, cust.id, branchId);
  const coverage = evaluateCoverage(planState, { id: service.id, pricePence: servicePricePence });
  let chargePence = servicePricePence;
  const coveredByPlan = coverage.kind === "covered";
  if (coverage.kind === "covered") {
    chargePence = 0;
  } else if (coverage.kind === "discount") {
    const discountPounds = computeMemberDiscount(Number(service.price ?? 0), coverage.config);
    chargePence = Math.max(0, servicePricePence - Math.round(discountPounds * 100));
  }

  // While the call-out fee is still to be confirmed, there's nothing to take yet.
  const callOut = visit?.visit_fee ? { postcode: visit.visit_postcode, pence: Math.round(visit.visit_fee * 100) } : null;
  const totalPence = visit && visit.visit_fee === null ? 0 : chargePence + (callOut?.pence ?? 0);
  const willPayNow =
    !!location.organization?.stripe_account_id &&
    !!location.organization?.stripe_charges_enabled &&
    totalPence > 0;

  const booking = await bookSlot(admin, {
    location_id: branchId,
    customer_id: cust.id,
    vehicle_id: vehicleId || null,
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
  }, inspectAt.atOnce);
  if (booking.error !== undefined) return { error: booking.error };

  if (coveredByPlan && planState) {
    await reserveCoverage(admin, planState, { id: service.id, pricePence: servicePricePence }, booking.id);
  }

  const orgName = location.organization?.name ?? location.name;
  const firstName = cust.full_name?.split(" ")[0] ?? "there";
  const typeLabel = service.name;
  const dateStr = ukInstant(scheduledAt).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });

  if (willPayNow) {
    const amountPence = totalPence;
    try {
      const session = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          customer_email: cust.email ?? undefined,
          line_items: checkoutLines({ name: `${service.name} — ${orgName}`, description: `Appointment on ${dateStr}`, pence: chargePence }, callOut),
          payment_intent_data: {
            application_fee_amount: platformFeePence(amountPence, effectiveFeePercent(location.organization!)),
            metadata: { booking_id: booking.id },
            receipt_email: cust.email ?? undefined,
          },
          metadata: { booking_id: booking.id },
          success_url: `${tenantOrigin(tenant.organization.slug)}/book/${booking.id}/paid?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${tenantOrigin(tenant.organization.slug)}/book/${booking.id}/cancelled`,
        },
        { stripeAccount: location.organization!.stripe_account_id! },
      );

      await admin
        .from("bookings")
        .update({ stripe_checkout_session_id: session.id })
        .eq("id", booking.id);

      if (!session.url) return { error: "Stripe did not return a checkout URL." };
      return { success: true, paymentUrl: session.url };
    } catch (err) {
      console.error("[dashboard/book] checkout session create failed", err);
      await admin.from("bookings").update({ status: "scheduled" }).eq("id", booking.id);
      after(tellGarage(booking.id, "new"));
      return {
        error:
          "Couldn't start the payment session. Your appointment is requested but not yet paid — please contact the garage.",
      };
    }
  }

  after(tellGarage(booking.id, "new"));
  if (cust.email) {
    await sendEmail({
      to: cust.email,
      organizationId: location.organization.id,
      subject: `Booking request received — ${typeLabel} at ${orgName}`,
      text: `Hi ${firstName},\n\nYour ${typeLabel} appointment request for ${dateStr} has been received by ${orgName}. They will confirm your booking shortly.${visit ? `\n\nWe'll come to the car at: ${visitAddressLine(visit)}\n${visitFeeNote(visit.visit_fee)}` : ""}${forBuyer ? `\n\n${buyerTermsNote(!!visit)}` : ""}\n\nThank you,\n${orgName}`,
    });
  }
  if (cust.phone) {
    await sendSms({
      to: cust.phone,
      body: `Hi ${firstName}, your ${typeLabel} request for ${dateStr} at ${orgName} has been received. We'll confirm shortly.`,
    });
  }

  return { success: true };
}
