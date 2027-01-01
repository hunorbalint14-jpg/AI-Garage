"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { releaseCoverage } from "@/lib/service-plans";
import { checkCredit } from "@/lib/account";
import { sendEmail, tenantPortalUrl, renderBrandedEmail, paragraphsToHtml, type EmailDetailRow } from "@/lib/email";
import { sendSms } from "@/lib/sms";
import { garageLabel, garageLocationBlock, garageLocationInline } from "@/lib/garage-identity";
import { bayCapacityAt, isBayFreeAt, visitSlotFree } from "@/lib/bay-availability";
import { loadVisitBranch, quoteVisit } from "@/lib/visit-fee";
import { callOutLabel, normalizePostcode, poundsText, readVisitDetails, visitAddressLine, visitFeeNote, type VisitDetails, type VisitQuote } from "@/lib/visits";
import { onlinePaymentToRefund } from "@/lib/booking-refund";
import { whyServiceIsFixed, type ServiceLock } from "@/lib/booking-edit";
import { tellCustomer } from "@/lib/booking-messages";
import { inspectionToPay } from "@/lib/booking-pay";
import { refundInvoice } from "@/app/staff/invoices/actions";
import { checkLocationHoursAt } from "@/lib/location-hours-check";
import { formatDayHours, formatWeeklySummary, ukDateTime, ukInstant } from "@/lib/business-hours";
import { listLocationStaff } from "@/lib/staff-directory";
import { resolveVehicleHighVoltage } from "@/lib/vehicle-fuel";
import { quoteLineVat, serviceNetUnitPrice, invoicedVatRate, isVatTreatment, type VatTreatment } from "@/lib/vat";
import { logAudit } from "@/lib/audit";
import { normalizeRegistration, validateRegistration } from "@/lib/registration";
import { findOrAddBuyersCar } from "@/lib/vehicle-owner";

export type BookingType = "mot" | "service" | "repair" | "diagnostic" | "other";
export type BookingStatus = "scheduled" | "in_progress" | "complete" | "cancelled" | "no_show";

export type CreateBookingResult =
  | { error: string }
  // Account credit control (#504): over-limit is a warning staff confirm
  // through (block mode requires owner/admin — the action refuses others).
  | { creditWarning: string }
  // Closed or full then is a warning, not a refusal: the form shows it and
  // re-submits with confirmTime=1 when staff choose to book anyway.
  | { timeWarning: string }
  | { success: true; bookingId: string };


function bookingTypeLabel(type: string): string {
  if (type === "mot") return "MOT";
  return type.charAt(0).toUpperCase() + type.slice(1);
}

function formatBookingDateTime(scheduledAt: string): string {
  return new Date(scheduledAt).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Why staff might not want this time: closed then, or every bay is busy. They
// can still go ahead.
async function timeWarningFor(
  admin: ReturnType<typeof createAdminClient>,
  location: { id: string; name: string },
  at: { scheduledAt: string; durationMinutes: number; isVisit: boolean; excludeBookingId?: string },
): Promise<string | null> {
  const warnings: string[] = [];
  const hoursCheck = await checkLocationHoursAt(admin, location.id, location.name, at.scheduledAt);
  if (hoursCheck.status === "closed_day") {
    warnings.push(`${location.name} is closed that day (${formatWeeklySummary(hoursCheck.weekly)}).`);
  } else if (hoursCheck.status === "outside_hours") {
    warnings.push(
      `That time is outside ${location.name}'s opening hours — open ${formatDayHours(hoursCheck.hours!)} that day.`,
    );
  }
  if (!at.isVisit) {
    const capacity = await bayCapacityAt({
      locationId: location.id,
      scheduledAt: ukInstant(at.scheduledAt).toISOString(),
      durationMinutes: at.durationMinutes,
      excludeBookingId: at.excludeBookingId,
    });
    if (!capacity.available) {
      warnings.push(
        capacity.totalBays === 1 ? "Your only bay is already busy then." : `All ${capacity.totalBays} bays are already busy then.`,
      );
    }
  }
  return warnings.join(" ") || null;
}

async function sendBookingConfirmation(args: {
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  garageName: string;
  locationName: string | null;
  address: string | null;
  garagePhone: string | null;
  garageLogoUrl: string | null;
  garageColor: string | null;
  organizationId: string;
  locationId: string;
  manageUrl: string;
  type: string;
  scheduledAt: string;
  registration: string | null;
  /** Where the car is, when a mechanic goes to it. */
  visit?: { address: string; fee: number | null } | null;
  /** An inspection the buyer can still pay for online. */
  toPay?: { pence: number; url: string } | null;
}): Promise<{ email: boolean; sms: boolean }> {
  const { visit = null, toPay = null } = args;
  const { customerName, customerEmail, customerPhone, garageName, locationName, address, garagePhone, garageLogoUrl, garageColor, organizationId, locationId, manageUrl, type, scheduledAt, registration } = args;
  const firstName = customerName.split(" ")[0] || "there";
  const dateStr = formatBookingDateTime(scheduledAt);
  const typeLabel = bookingTypeLabel(type);
  const regSuffix = registration ? ` for ${registration}` : "";
  // The branch the customer is booked into — named in every channel so they
  // know which site to attend (org name alone is ambiguous for multi-branch).
  const identity = { orgName: garageName, locationName, address, visit: visit?.address };
  const where = garageLabel(identity);
  const at = visit ? "with" : "at";
  const feeNote = visit ? `\n\n${visitFeeNote(visit.fee)}` : "";
  const total = toPay && poundsText(toPay.pence / 100);
  const payNote = toPay ? `\n\nPlease pay ${total} online before your appointment: ${toPay.url}` : "";
  const locationBlock = garageLocationBlock(identity); // label + address, multi-line
  const addrLine = address?.trim() ? address.trim() : null;
  // Self-serve reschedule/cancel in the customer portal instead of "reply/call".
  const manageLine = `Need to reschedule or cancel? Manage your booking online: ${manageUrl}${garagePhone ? `\nOr call us on ${garagePhone}.` : ""}`;

  const emailText = `Hi ${firstName},

Your ${typeLabel} appointment${regSuffix} ${at} ${where} is confirmed for ${dateStr}.

Location:
${locationBlock}${feeNote}${payNote}

${manageLine}

Thank you,
${garageName}`;

  const details: EmailDetailRow[] = [
    { label: "When", value: dateStr },
    { label: "Where", value: visit ? locationBlock : addrLine ? `${where}\n${addrLine}` : where },
    ...(visit?.fee != null ? [{ label: "Call-out fee", value: poundsText(visit.fee) }] : []),
    ...(total ? [{ label: "To pay", value: total }] : []),
    ...(registration ? [{ label: "Vehicle", value: registration } as EmailDetailRow] : []),
    { label: "Service", value: typeLabel },
  ];
  const emailHtml = renderBrandedEmail({
    brandName: garageName,
    logoUrl: garageLogoUrl,
    accentColor: garageColor ?? undefined,
    badge: "Confirmed",
    heading: "Booking confirmed",
    bodyHtml: paragraphsToHtml(`Hi ${firstName},\n\nYour ${typeLabel} appointment${regSuffix} ${at} ${where} is confirmed for ${dateStr}.${total ? `\n\nPlease pay ${total} online before your appointment.` : ""}`),
    details,
    cta: toPay ? { url: toPay.url, label: `Pay ${total}` } : { url: manageUrl, label: "Manage booking" },
    footerNote: `Reschedule or cancel anytime${toPay ? `: ${manageUrl}` : ""}${garagePhone ? ` · or call us on ${garagePhone}` : ""}.`,
  });

  const smsText = `Hi ${firstName}, your ${typeLabel} appointment${regSuffix} ${at} ${garageLocationInline(identity)} is confirmed for ${dateStr}.${visit ? ` ${visitFeeNote(visit.fee)}` : ""}${toPay ? ` Please pay ${total} online before then: ${toPay.url}` : ""} Reschedule or cancel: ${manageUrl}`;

  const result = { email: false, sms: false };

  if (customerEmail) {
    const emailResult = await sendEmail({
      to: customerEmail,
      organizationId,
      locationId,
      subject: `Booking confirmed — ${typeLabel} ${at} ${where}`,
      text: emailText,
      html: emailHtml,
    });
    result.email = emailResult.success;
  }

  if (customerPhone) {
    const smsResult = await sendSms({ organizationId, to: customerPhone, body: smsText });
    result.sms = smsResult.success;
  }

  return result;
}

export async function createBooking(formData: FormData): Promise<CreateBookingResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const customerId = (formData.get("customerId") as string | null)?.trim();
  let vehicleId = (formData.get("vehicleId") as string | null)?.trim() || null;
  const isVisit = formData.get("inspectAt") === "seller";
  const bayId = isVisit ? null : (formData.get("bayId") as string | null)?.trim() || null;
  const scheduledAt = (formData.get("scheduledAt") as string | null)?.trim();
  const durationStr = (formData.get("durationMinutes") as string | null)?.trim();
  const type = (formData.get("type") as string | null)?.trim();
  const serviceId = (formData.get("serviceId") as string | null)?.trim() || null;
  const notes = (formData.get("notes") as string | null)?.trim() || null;
  const sendConfirmation = formData.get("sendConfirmation") === "on";
  // Set by convertQuoteToBooking: links the booking back to the source quote so
  // startBooking seeds the job with the quote's (approved) items.
  const fromQuoteId = (formData.get("fromQuoteId") as string | null)?.trim() || null;

  if (!customerId) return { error: "Customer is required." };
  if (!scheduledAt) return { error: "Date and time are required." };
  if (!type?.trim()) return { error: "Appointment type is required." };

  const duration = durationStr ? parseInt(durationStr, 10) : 60;
  if (Number.isNaN(duration) || duration < 15 || duration > 480) {
    return { error: "Duration must be between 15 and 480 minutes." };
  }

  // Account credit control (#504): warn (or block, per org setting) when the
  // account is over its limit. Staff confirm through a warning; block mode
  // only lets owners/admins proceed.
  //
  // The check always runs: confirmCredit only acknowledges the WARNING. It
  // used to skip the whole check, so any staff member could post
  // confirmCredit=1 and book past a block meant for owners/admins (AI Scan
  // alert #13).
  const credit = await checkCredit(admin, customerId, ctx.organization.id);
  if (credit.state !== "ok") {
    const fmt = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
    const detail = `${fmt(credit.balance)} on account against a ${fmt(credit.limit)} limit`;
    const isManager = ctx.orgRole === "owner" || ctx.orgRole === "admin";
    if (credit.state === "block" && !isManager) {
      return { error: `Credit limit reached — ${detail}. An owner or admin must approve further work on account.` };
    }
    if (formData.get("confirmCredit") !== "1") {
      return { creditWarning: `${credit.state === "block" ? "Credit limit reached" : "Over credit limit"} — ${detail}.` };
    }
  }

  const isoScheduled = ukInstant(scheduledAt).toISOString();

  // Reject double-booking on the same bay.
  if (bayId) {
    const free = await isBayFreeAt({
      locationId: ctx.location.id,
      bayId,
      scheduledAt: isoScheduled,
      durationMinutes: duration,
    });
    if (!free) {
      return { error: "That bay is already booked for an overlapping time. Pick a different bay or time." };
    }
  }

  // Warn (but let staff confirm through) when the time is outside opening hours
  // or every bay is busy: staff may squeeze a car in, but not without knowing.
  if (formData.get("confirmTime") !== "1") {
    const timeWarning = await timeWarningFor(admin, ctx.location, { scheduledAt, durationMinutes: duration, isVisit });
    if (timeWarning) return { timeWarning };
  }

  const [customerRes, vehicleRes, orgRes, serviceRes, locRes] = await Promise.all([
    admin.from("customers").select("id, full_name, email, phone, organization_id").eq("id", customerId).maybeSingle(),
    vehicleId
      ? admin.from("vehicles").select("id, registration, customer_id, organization_id").eq("id", vehicleId).maybeSingle()
      : Promise.resolve({ data: null }),
    admin.from("organizations").select("name, phone, logo_url, primary_color").eq("id", ctx.organization.id).maybeSingle(),
    serviceId
      ? admin.from("services").select("id, location_id, pre_purchase").eq("id", serviceId).maybeSingle()
      : Promise.resolve({ data: null }),
    // The active branch's address — printed in the confirmation so the customer
    // knows which site to attend (ctx.location already carries name + id).
    admin.from("locations").select("address").eq("id", ctx.location.id).maybeSingle(),
  ]);

  const locationAddress = (locRes.data as { address: string | null } | null)?.address ?? null;

  const customer = customerRes.data as { id: string; full_name: string | null; email: string | null; phone: string | null; organization_id: string } | null;
  if (!customer || customer.organization_id !== ctx.organization.id) {
    return { error: "Customer not found in this organisation." };
  }

  // Vehicles are customer-global (org-scoped); location_id is just the servicing
  // branch, not an access boundary. The picker lists the customer's vehicles
  // org-wide, so scope the check the same way: the vehicle must belong to the
  // selected customer (already org-verified above) and to this org — NOT to the
  // active branch, or booking a customer's vehicle from another branch 404s.
  let vehicle = vehicleRes.data as { id: string; registration: string; customer_id: string | null; organization_id: string } | null;
  if (vehicleId && (!vehicle || vehicle.customer_id !== customerId || vehicle.organization_id !== ctx.organization.id)) {
    return { error: "Vehicle not found for this customer." };
  }

  // fromQuoteId arrives as form data, so it is untrusted even though the UI
  // only sets it from convertQuoteToBooking. startBooking copies the quote's
  // line items into the job, so an unchecked id would let staff read another
  // branch's or tenant's quote (AI Scan alert #39). Same rule as the convert
  // action: a quote at this branch, for this customer.
  if (fromQuoteId) {
    const { data: srcQuote } = await admin
      .from("quotes")
      .select("id, location_id, customer_id")
      .eq("id", fromQuoteId)
      .maybeSingle();
    const q = srcQuote as { id: string; location_id: string; customer_id: string | null } | null;
    if (!q || q.location_id !== ctx.location.id || q.customer_id !== customerId) {
      return { error: "Quote not found for this customer." };
    }
  }

  // Only carry through a service that belongs to this location; the picker may
  // submit a fallback type (e.g. "mot") that maps to no service row.
  const service = serviceRes.data as { id: string; location_id: string; pre_purchase: boolean } | null;
  const validServiceId = service && service.location_id === ctx.location.id ? service.id : null;

  let visit: (VisitDetails & { visit_fee: number; visit_travel_minutes: number }) | null = null;
  if (isVisit) {
    if (!validServiceId || !service?.pre_purchase) return { error: "Only a pre-purchase inspection can be a visit to the seller." };
    const { settings } = await loadVisitBranch(admin, ctx.location.id);
    if (settings.place === "garage") return { error: "This branch doesn't do visits. You can turn them on in Settings." };
    const details = readVisitDetails(formData);
    if ("error" in details) return details;
    const fee = parseVisitFee(formData.get("visitFee"));
    if (fee === null) return { error: "Enter the call-out fee, up to £1,000. Use 0 if the visit is free." };
    const slot = { locationId: ctx.location.id, scheduledAt: isoScheduled, durationMinutes: duration };
    if (!(await visitSlotFree({ ...slot, travelMinutes: settings.travelMinutes, atOnce: settings.atOnce }))) {
      return { error: ALREADY_OUT };
    }
    visit = { ...details.value, visit_fee: fee, visit_travel_minutes: settings.travelMinutes };
  }

  // A buyer's inspection is for a car that isn't theirs, so it is found by
  // registration, not in their vehicles. Last step before the booking, so a
  // refused or unconfirmed booking adds no car.
  if (validServiceId && service?.pre_purchase) {
    const reg = (formData.get("buyersCarRegistration") as string | null) ?? "";
    const regError = validateRegistration(reg);
    if (regError) return { error: regError };
    vehicle = {
      ...(await findOrAddBuyersCar(admin, {
        organizationId: ctx.organization.id,
        locationId: ctx.location.id,
        registration: normalizeRegistration(reg),
      })),
      customer_id: null,
      organization_id: ctx.organization.id,
    };
    vehicleId = vehicle.id;
  }

  const { data: booking, error } = await admin
    .from("bookings")
    .insert({
      location_id: ctx.location.id,
      customer_id: customerId,
      vehicle_id: vehicleId,
      bay_id: bayId || null,
      scheduled_at: isoScheduled,
      duration_minutes: duration,
      type,
      service_id: validServiceId,
      notes,
      ...visit,
      ...(fromQuoteId ? { from_quote_id: fromQuoteId } : {}),
    })
    .select("id")
    .single();

  if (error) return { error: error.message };

  if (sendConfirmation) {
    await sendBookingConfirmation({
      customerName: customer.full_name ?? "there",
      customerEmail: customer.email,
      customerPhone: customer.phone,
      garageName: orgRes.data?.name ?? ctx.organization.name,
      locationName: ctx.location.name,
      address: locationAddress,
      garagePhone: orgRes.data?.phone ?? null,
      garageLogoUrl: orgRes.data?.logo_url ?? null,
      garageColor: orgRes.data?.primary_color ?? null,
      organizationId: ctx.organization.id,
      locationId: ctx.location.id,
      manageUrl: tenantPortalUrl(ctx.organization.slug),
      type,
      scheduledAt: isoScheduled,
      registration: vehicle?.registration ?? null,
      visit: visit && { address: visitAddressLine(visit)!, fee: visit.visit_fee },
      toPay: service?.pre_purchase ? await inspectionToPay(admin, booking.id) : null,
    });
  }

  revalidatePath("/staff/bookings");
  return { success: true, bookingId: booking.id };
}

const ALREADY_OUT = "Your mechanics are already out on a visit then, counting the drive. Pick a different time.";

function parseVisitFee(raw: FormDataEntryValue | null): number | null {
  const fee = Math.round(Number(typeof raw === "string" && raw.trim() ? raw : NaN) * 100) / 100;
  return fee >= 0 && fee <= 1000 ? fee : null;
}

/** For the staff booking form. Staff can still type their own fee. */
export async function quoteVisitForStaff(rawPostcode: string): Promise<VisitQuote | { error: string }> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const postcode = normalizePostcode(String(rawPostcode));
  if (!postcode) return { error: "Enter the full postcode, such as SM1 4AB." };
  return quoteVisit(await loadVisitBranch(createAdminClient(), ctx.location.id), postcode);
}

/** The buyer booked while the distance couldn't be looked up, so the garage sets the fee and tells them. */
export async function setVisitFee(bookingId: string, rawFee: string): Promise<UpdateBookingStatusResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const fee = parseVisitFee(rawFee);
  if (fee === null) return { error: "Enter the call-out fee, up to £1,000. Use 0 if the visit is free." };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("bookings")
    .update({ visit_fee: fee })
    .eq("id", bookingId)
    .eq("location_id", ctx.location.id)
    .eq("status", "scheduled")
    .not("visit_postcode", "is", null)
    .is("visit_fee", null)
    .select("type, scheduled_at, visit_postcode, visit_address, customer:customers(full_name, email, phone), vehicle:vehicles(registration)");
  if (error) return { error: error.message };
  const booking = (data as unknown as VisitMessageRow[] | null)?.[0];
  if (!booking) return { error: "This booking's call-out fee is already set." };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "booking.visit_fee_set",
    entityType: "booking",
    entityId: bookingId,
    metadata: { visit_fee: fee },
  });
  const { data: org } = await admin.from("organizations").select("name, phone, logo_url, primary_color").eq("id", ctx.organization.id).maybeSingle();
  await sendBookingConfirmation({
    customerName: booking.customer?.full_name ?? "there",
    customerEmail: booking.customer?.email ?? null,
    customerPhone: booking.customer?.phone ?? null,
    garageName: org?.name ?? ctx.organization.name,
    locationName: ctx.location.name,
    address: null,
    garagePhone: org?.phone ?? null,
    garageLogoUrl: org?.logo_url ?? null,
    garageColor: org?.primary_color ?? null,
    organizationId: ctx.organization.id,
    locationId: ctx.location.id,
    manageUrl: tenantPortalUrl(ctx.organization.slug),
    type: booking.type,
    scheduledAt: booking.scheduled_at,
    registration: booking.vehicle?.registration ?? null,
    visit: { address: visitAddressLine(booking)!, fee },
    toPay: await inspectionToPay(admin, bookingId),
  });

  revalidatePath(`/staff/bookings/${bookingId}`);
  return { success: true };
}

type VisitMessageRow = {
  type: string;
  scheduled_at: string;
  visit_postcode: string | null;
  visit_address: string | null;
  customer: { full_name: string | null; email: string | null; phone: string | null } | null;
  vehicle: { registration: string } | null;
};

export type UpdateBookingStatusResult = { error: string } | { success: true; jobId?: string };

/** A call-out fee as its own line on a job. The fee includes any VAT, and job lines are stored without it. */
async function addCallOutItem(
  admin: ReturnType<typeof createAdminClient>,
  args: { jobId: string; postcode: string; fee: number; treatment: VatTreatment; rate: number; paidOnline: boolean },
) {
  const { error } = await admin.from("job_items").insert({
    job_id: args.jobId,
    description: `${callOutLabel(args.postcode)}${args.paidOnline ? " (paid online)" : ""}`,
    type: "labour",
    quantity: 1,
    unit_price: args.paidOnline ? 0 : serviceNetUnitPrice(args.fee, true, args.rate),
    vat_rate: args.rate,
    vat_treatment: args.treatment,
  });
  if (error) console.error("[bookings] call-out line failed", { jobId: args.jobId, error: error.message });
}

export async function startBooking(bookingId: string): Promise<UpdateBookingStatusResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data: booking, error: bookingFetchErr } = await admin
    .from("bookings")
    .select("id, location_id, customer_id, vehicle_id, service_id, assigned_to, type, notes, status, paid_at, covered_by_plan, visit_postcode, visit_fee")
    .eq("id", bookingId)
    .maybeSingle();

  if (bookingFetchErr) return { error: `Booking lookup failed: ${bookingFetchErr.message}` };
  if (!booking || booking.location_id !== ctx.location.id) return { error: "Booking not found." };

  // from_quote_id is a v2 column. Load it separately so that environments
  // that haven't run the v2 migration yet don't fail the whole select. Falls
  // back to null on any error (missing column, RLS, etc.).
  let fromQuoteId: string | null = null;
  try {
    const { data: extra } = await admin
      .from("bookings")
      .select("from_quote_id")
      .eq("id", bookingId)
      .maybeSingle();
    fromQuoteId = (extra as { from_quote_id: string | null } | null)?.from_quote_id ?? null;
  } catch {
    fromQuoteId = null;
  }
  if (booking.status === "complete" || booking.status === "cancelled") {
    return { error: `Booking is ${booking.status}.` };
  }
  // Claimed first, so two clicks can't make two jobs.
  const { data: claimed, error: claimErr } = await admin
    .from("bookings")
    .update({ status: "in_progress" })
    .eq("id", bookingId)
    .eq("status", booking.status)
    .neq("status", "in_progress")
    .select("id");
  if (claimErr) return { error: claimErr.message };
  if (!claimed?.length) {
    const { data: started } = await admin.from("jobs").select("id").eq("booking_id", bookingId).limit(1).maybeSingle();
    return started ? { success: true, jobId: started.id } : { error: "This booking has just changed. Refresh the page." };
  }

  // Create job linked to this booking. Carry over the booking's assigned
  // technician so staff don't have to reassign on the job — without this the
  // assignment is silently dropped on conversion (looked like assigning twice).
  const { data: job, error: jobErr } = await admin
    .from("jobs")
    .insert({
      location_id: ctx.location.id,
      customer_id: booking.customer_id,
      vehicle_id: booking.vehicle_id,
      booking_id: booking.id,
      assigned_to: booking.assigned_to,
      description: bookingTypeLabel(booking.type),
      notes: booking.notes,
    })
    .select("id")
    .single();

  if (jobErr) {
    await admin.from("bookings").update({ status: booking.status }).eq("id", bookingId).eq("status", "in_progress");
    return { error: jobErr.message };
  }

  // Auto-flag high voltage from the vehicle's DVLA fuel type (EV / hybrid).
  // Best-effort: a failed/again-unavailable lookup just leaves it unflagged,
  // and staff can still toggle it by hand on the job card.
  try {
    if (await resolveVehicleHighVoltage(admin, booking.vehicle_id)) {
      await admin.from("jobs").update({ high_voltage: true }).eq("id", job.id);
    }
  } catch (e) {
    console.error("[startBooking] HV auto-flag failed", e);
  }

  // Seed the job with a line item from the booked service so the
  // mechanic doesn't have to retype it. Only when the booking has a
  // service_id — older bookings made before service_id was wired up
  // skip this and just get an empty items list.
  if (booking.service_id) {
    const { data: service } = await admin
      .from("services")
      .select("name, price, vat_included, vat_treatment")
      .eq("id", booking.service_id)
      .eq("location_id", ctx.location.id)
      .maybeSingle();
    if (service) {
      // Paid online: the booking already has its own paid invoice, so the job
      // must not charge for the service again, unless that payment was refunded.
      let paid = !!booking.paid_at;
      if (paid) {
        const { data: refunded } = await admin
          .from("invoices")
          .select("id")
          .eq("booking_id", booking.id)
          .eq("status", "refunded")
          .maybeSingle();
        paid = !refunded;
      }
      // With a plan, only the call-out fee was paid online. The invoice takes the service off.
      const paidOnline = paid && !booking.covered_by_plan;
      const svcTreatment = isVatTreatment(service.vat_treatment) ? service.vat_treatment : "standard";
      const svcRate = await invoicedVatRate(admin, ctx.organization.id, svcTreatment);
      await admin.from("job_items").insert({
        job_id: job.id,
        description: paidOnline ? `${service.name} (paid online)` : service.name,
        type: "labour",
        quantity: 1,
        // Store net — the invoice adds VAT on top, and vat_included prices
        // are the advertised gross (see src/lib/vat.ts).
        unit_price: paidOnline
          ? 0
          : serviceNetUnitPrice(Number(service.price ?? 0), service.vat_included !== false, svcRate),
        service_id: booking.service_id,
        vat_rate: svcRate,
        vat_treatment: svcTreatment,
      });
      if (booking.visit_postcode && Number(booking.visit_fee) > 0) {
        await addCallOutItem(admin, {
          jobId: job.id,
          postcode: booking.visit_postcode,
          fee: Number(booking.visit_fee),
          treatment: svcTreatment,
          rate: svcRate,
          paidOnline: paid,
        });
      }
    }
  }

  // If the booking came from a quote (declined-and-rebook, or an approved
  // quote converted to a booking), seed the new job with the quote's items so
  // the mechanic doesn't retype them. Partial approvals only carry the items
  // the customer actually ticked.
  // Only seed from a quote in this organisation: defence in depth for rows
  // written before createBooking checked the quote (AI Scan alert #39).
  const { data: quoteRow } = fromQuoteId
    ? await admin
        .from("quotes")
        .select("approved_item_ids")
        .eq("id", fromQuoteId)
        .eq("organization_id", ctx.organization.id)
        .maybeSingle()
    : { data: null };
  if (fromQuoteId && quoteRow) {
    const { data: quoteItems } = await admin
      .from("quote_items")
      .select("id, description, type, quantity, unit_price, no_vat, labour_source")
      .eq("quote_id", fromQuoteId)
      .order("sort_order");
    const approved = new Set(((quoteRow as { approved_item_ids: string[] | null } | null)?.approved_item_ids ?? []) as string[]);
    if (quoteItems && quoteItems.length > 0) {
      type QuoteItemRow = { id: string; description: string; type: string; quantity: number; unit_price: number; no_vat: boolean; labour_source: string | null };
      const rows = (quoteItems as QuoteItemRow[])
        .filter((it) => approved.size === 0 || approved.has(it.id))
        .map((it) => ({
          job_id: job.id,
          description: it.description,
          type: it.type,
          quantity: it.quantity,
          unit_price: it.unit_price,
          labour_source: it.labour_source,
          ...quoteLineVat(it),
        }));
      if (rows.length > 0) await admin.from("job_items").insert(rows);
    }
  }

  revalidatePath("/staff/bookings");
  revalidatePath(`/staff/bookings/${bookingId}`);
  revalidatePath("/staff");
  return { success: true, jobId: job.id };
}

/**
 * A car that's here now: a booking for this minute, started straight away, so
 * the diary and the job card both know about it.
 */
export async function startWalkIn(
  formData: FormData,
): Promise<{ error: string } | { creditWarning: string } | { success: true; bookingId: string; jobId?: string }> {
  if (!formData.get("vehicleId")) return { error: "Choose the car, or add it." };
  formData.set("scheduledAt", ukDateTime(new Date()));
  formData.set("confirmTime", "1");
  const booked = await createBooking(formData);
  if ("error" in booked || "creditWarning" in booked) return booked;
  if ("timeWarning" in booked) return { error: booked.timeWarning };
  // If only the start fails, the booking is there to start from.
  const started = await startBooking(booked.bookingId);
  return { success: true, bookingId: booked.bookingId, jobId: "jobId" in started ? started.jobId : undefined };
}

/** Corrects what a booking is for. Its time, bay and technician have their own actions. */
export async function updateBookingDetails(bookingId: string, formData: FormData): Promise<UpdateBookingStatusResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data } = await admin
    .from("bookings")
    .select("status, customer_id, vehicle_id, service_id, type, notes, duration_minutes, paid_at, covered_by_plan, from_quote_id, service:services(pre_purchase)")
    .eq("id", bookingId)
    .eq("location_id", ctx.location.id)
    .maybeSingle();
  const booking = data as unknown as (ServiceLock & {
    status: string;
    customer_id: string;
    vehicle_id: string | null;
    service_id: string | null;
    type: string;
    notes: string | null;
    duration_minutes: number;
  }) | null;
  if (!booking) return { error: "Booking not found." };
  if (booking.status !== "scheduled") return { error: "Work on this booking has started, so change it on the job card." };

  const change: Record<string, string | null> = {
    notes: (formData.get("notes") as string | null)?.trim() || null,
  };

  const vehicleId = formData.get("vehicleId") as string | null;
  if (vehicleId !== null && vehicleId !== (booking.vehicle_id ?? "")) {
    if (booking.service?.pre_purchase) return { error: "Cancel this booking and make a new one to inspect a different car." };
    if (vehicleId) {
      const { data: vehicle } = await admin
        .from("vehicles")
        .select("id")
        .eq("id", vehicleId)
        .eq("customer_id", booking.customer_id)
        .eq("organization_id", ctx.organization.id)
        .maybeSingle();
      if (!vehicle) return { error: "Vehicle not found for this customer." };
    }
    change.vehicle_id = vehicleId || null;
  }

  const serviceId = formData.get("serviceId") as string | null;
  if (serviceId && serviceId !== booking.service_id) {
    const locked = whyServiceIsFixed(booking);
    if (locked) return { error: locked };
    const { data: service } = await admin
      .from("services")
      .select("id, name, pre_purchase")
      .eq("id", serviceId)
      .eq("location_id", ctx.location.id)
      .eq("active", true)
      .maybeSingle();
    if (!service || service.pre_purchase) return { error: "That service can't be booked here." };
    change.service_id = service.id;
    change.type = service.name;
  }

  // First, because it can refuse: the bay may be busy for the longer time.
  const minutes = Number(formData.get("durationMinutes") || booking.duration_minutes);
  if (minutes !== booking.duration_minutes) {
    const resized = await moveBooking({ bookingId, durationMinutes: minutes });
    if ("error" in resized) return resized;
  }

  const { error } = await admin.from("bookings").update(change).eq("id", bookingId).eq("location_id", ctx.location.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "booking.update",
    entityType: "booking",
    entityId: bookingId,
    metadata: { from: { service: booking.type, vehicle_id: booking.vehicle_id }, to: change },
  });
  revalidatePath(`/staff/bookings/${bookingId}`);
  revalidatePath("/staff/bookings");
  revalidatePath("/staff");
  return { success: true };
}

export async function cancelBooking(bookingId: string, notifyCustomer: boolean): Promise<UpdateBookingStatusResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("bookings")
    .update({ status: "cancelled" })
    .eq("id", bookingId)
    .eq("location_id", ctx.location.id)
    .in("status", ["scheduled", "payment_pending", "in_progress"])
    .select("id, scheduled_at");

  if (error) return { error: error.message };
  if (!data.length) return { error: "This booking is already closed. Refresh the page." };
  await releaseCoverage(admin, bookingId);
  await logAudit({
    organizationId: ctx.organization.id,
    action: "booking.cancel",
    entityType: "booking",
    entityId: bookingId,
    metadata: { scheduled_at: data[0].scheduled_at, customer_told: notifyCustomer },
  });
  if (notifyCustomer) after(tellCustomer(bookingId, "cancelled"));

  revalidatePath("/staff/bookings");
  revalidatePath(`/staff/bookings/${bookingId}`);
  revalidatePath("/staff");
  return { success: true };
}

export async function markNoShow(bookingId: string): Promise<UpdateBookingStatusResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { error } = await admin
    .from("bookings")
    .update({ status: "no_show" })
    .eq("id", bookingId)
    .eq("location_id", ctx.location.id);

  if (error) return { error: error.message };
  await releaseCoverage(admin, bookingId);

  revalidatePath("/staff/bookings");
  revalidatePath(`/staff/bookings/${bookingId}`);
  revalidatePath("/staff");
  return { success: true };
}

/**
 * The mechanic set off but couldn't inspect the car. The garage keeps the
 * call-out fee, as the buyer agreed, and anything else paid online goes back.
 */
export async function markVisitWasted(bookingId: string): Promise<UpdateBookingStatusResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data } = await admin
    .from("bookings")
    .select("type, scheduled_at, customer_id, vehicle_id, visit_postcode, visit_address, visit_fee, paid_at, paid_amount_pence, customer:customers(full_name, email, phone), vehicle:vehicles(registration), service:services(vat_treatment)")
    .eq("id", bookingId)
    .eq("location_id", ctx.location.id)
    .maybeSingle();
  const booking = data as unknown as
    | (VisitMessageRow & {
        customer_id: string | null;
        vehicle_id: string | null;
        visit_fee: number | null;
        paid_at: string | null;
        paid_amount_pence: number | null;
        service: { vat_treatment: string | null } | null;
      })
    | null;
  if (!booking?.visit_postcode) return { error: "Visit not found." };

  const feePence = Math.round(Number(booking.visit_fee ?? 0) * 100);
  let invoiceId: string | null = null;
  let refundPence = 0;
  if (booking.paid_at) {
    const { data: invoice } = await admin.from("invoices").select("id").eq("booking_id", bookingId).maybeSingle();
    invoiceId = (invoice?.id as string | undefined) ?? null;
    if (!invoiceId) return { error: "This was paid online but its invoice isn't ready yet. Try again in a minute." };
    const { data: notes } = await admin.from("credit_notes").select("total").eq("invoice_id", invoiceId);
    const refunded = ((notes ?? []) as { total: number }[]).reduce((sum, n) => sum + Math.round(Number(n.total) * 100), 0);
    refundPence = Math.max(0, (booking.paid_amount_pence ?? 0) - feePence - refunded);
    if (refundPence > 0 && !hasPermission(ctx, "invoices")) {
      return { error: "This gives the buyer a refund, so ask someone who can manage invoices to do it." };
    }
  }

  // Claimed first, so two clicks can't refund twice. Put back if the refund fails.
  const setStatus = (from: string, to: string) =>
    admin.from("bookings").update({ status: to }).eq("id", bookingId).eq("location_id", ctx.location.id).eq("status", from).select("id");
  const { data: claimed, error } = await setStatus("scheduled", "no_show");
  if (error) return { error: error.message };
  if (!claimed?.length) return { error: "Only a visit that hasn't started can be marked as wasted." };
  if (invoiceId && refundPence > 0) {
    const refund = await refundInvoice(invoiceId, { amountPence: refundPence, reason: "Visit wasted: the inspection couldn't go ahead" });
    if ("error" in refund) {
      await setStatus("no_show", "scheduled");
      return refund;
    }
  }
  await releaseCoverage(admin, bookingId);

  // Not paid yet: a finished job holding just the call-out fee, ready to invoice.
  let jobId: string | undefined;
  if (!booking.paid_at && feePence > 0) {
    const { data: job, error: jobError } = await admin
      .from("jobs")
      .insert({
        location_id: ctx.location.id,
        customer_id: booking.customer_id,
        vehicle_id: booking.vehicle_id,
        booking_id: bookingId,
        description: "Wasted visit",
        status: "complete",
      })
      .select("id")
      .single();
    if (jobError) console.error("[markVisitWasted] job failed", { bookingId, error: jobError.message });
    else {
      jobId = job.id as string;
      const booked = booking.service?.vat_treatment;
      const treatment = isVatTreatment(booked) ? booked : "standard";
      await addCallOutItem(admin, {
        jobId,
        postcode: booking.visit_postcode,
        fee: feePence / 100,
        treatment,
        rate: await invoicedVatRate(admin, ctx.organization.id, treatment),
        paidOnline: false,
      });
    }
  }

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "booking.visit_wasted",
    entityType: "booking",
    entityId: bookingId,
    metadata: { call_out_pence: feePence, refunded_pence: refundPence },
  });

  const where = garageLabel({ orgName: ctx.organization.name, locationName: ctx.location.name });
  const reg = booking.vehicle?.registration ? ` ${booking.vehicle.registration}` : " the car";
  const money = [
    refundPence > 0 && `We've refunded ${poundsText(refundPence / 100)}. It can take 5 to 10 days to reach your card.`,
    feePence > 0 &&
      (booking.paid_at
        ? `We've kept the ${poundsText(feePence / 100)} call-out fee, because our mechanic had already set off.`
        : `The ${poundsText(feePence / 100)} call-out fee is still to pay, because our mechanic had already set off. We'll send you an invoice.`),
  ].filter(Boolean);
  const body = [
    `Hi ${booking.customer?.full_name?.split(" ")[0] || "there"},`,
    `We went to inspect${reg} on ${formatBookingDateTime(booking.scheduled_at)}, but the inspection couldn't go ahead.`,
    ...money,
    `If you'd still like it inspected, book again or get in touch with us.`,
    where,
  ];
  if (booking.customer?.email) {
    await sendEmail({ to: booking.customer.email, organizationId: ctx.organization.id, locationId: ctx.location.id, subject: `Your inspection couldn't go ahead — ${where}`, text: body.join("\n\n") });
  } else if (booking.customer?.phone) {
    await sendSms({ organizationId: ctx.organization.id, to: booking.customer.phone, body: body.join(" ") });
  }

  revalidatePath("/staff/bookings");
  revalidatePath(`/staff/bookings/${bookingId}`);
  revalidatePath("/staff");
  return { success: true, jobId };
}

export type ChargeNoShowResult = { error: string } | { success: true; amountPence: number };

const NO_SHOW_UNCONFIRMED = "We couldn't confirm that the fee was taken. Check the payment in Stripe.";

// Charge the org's no-show fee against the card saved at booking time.
// Always a deliberate staff click — never automatic — and only possible once
// the booking is already marked no_show.
export async function chargeNoShowFee(bookingId: string): Promise<ChargeNoShowResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const [{ data: bookingData }, { data: orgData }] = await Promise.all([
    admin
      .from("bookings")
      .select(
        "id, status, stripe_customer_id, card_payment_method_id, card_on_file_at, no_show_charged_at, customer:customers(full_name)",
      )
      .eq("id", bookingId)
      .eq("location_id", ctx.location.id)
      .maybeSingle(),
    admin
      .from("organizations")
      .select(
        "no_show_fee_pence, stripe_account_id, stripe_charges_enabled, tenant_plan, tenant_subscription_status, tenant_current_period_end, tenant_trial_end",
      )
      .eq("id", ctx.organization.id)
      .maybeSingle(),
  ]);

  type BookingRow = {
    id: string;
    status: string;
    stripe_customer_id: string | null;
    card_payment_method_id: string | null;
    card_on_file_at: string | null;
    no_show_charged_at: string | null;
    customer: { full_name: string | null } | null;
  };
  type OrgRow = {
    no_show_fee_pence: number;
    stripe_account_id: string | null;
    stripe_charges_enabled: boolean | null;
    tenant_plan: string | null;
    tenant_subscription_status: string | null;
    tenant_current_period_end: string | null;
    tenant_trial_end: string | null;
  };
  const booking = bookingData as unknown as BookingRow | null;
  const org = orgData as OrgRow | null;

  if (!booking) return { error: "Booking not found." };
  if (booking.status !== "no_show") return { error: "Mark the booking as no-show first." };
  if (booking.no_show_charged_at) return { error: "The no-show fee was already charged." };
  if (!booking.stripe_customer_id || !booking.card_payment_method_id) {
    return { error: "No card on file for this booking." };
  }
  if (!org?.stripe_account_id || !org.stripe_charges_enabled) {
    return { error: "Stripe is not active for this organisation." };
  }
  const amountPence = Number(org.no_show_fee_pence) || 0;
  if (amountPence <= 0) return { error: "No-show fee is not configured in Settings." };

  const { stripe, platformFeePence } = await import("@/lib/stripe");
  const { effectiveFeePercent } = await import("@/lib/tenant-plans");

  // Claimed before the charge, so two people clicking together, or a save that
  // fails afterwards, can't take the fee twice.
  const { data: claimed, error: claimErr } = await admin
    .from("bookings")
    .update({ no_show_charged_at: new Date().toISOString(), no_show_charge_amount_pence: amountPence, no_show_charge_error: NO_SHOW_UNCONFIRMED })
    .eq("id", booking.id)
    .is("no_show_charged_at", null)
    .select("id");
  if (claimErr) return { error: claimErr.message };
  if (!claimed?.length) return { error: "The no-show fee was already charged." };

  try {
    const intent = await stripe.paymentIntents.create(
      {
        amount: amountPence,
        currency: "gbp",
        customer: booking.stripe_customer_id,
        payment_method: booking.card_payment_method_id,
        off_session: true,
        confirm: true,
        description: "No-show fee",
        application_fee_amount: platformFeePence(amountPence, effectiveFeePercent(org)),
        metadata: { booking_id: booking.id, kind: "no_show_fee" },
      },
      { stripeAccount: org.stripe_account_id },
    );

    const { error: saveErr } = await admin.from("bookings").update({ no_show_charge_intent_id: intent.id, no_show_charge_error: null }).eq("id", booking.id);
    if (saveErr) console.error("[bookings] no-show charge taken, payment id not saved", { bookingId: booking.id, intent: intent.id });

    await logAudit({
      organizationId: ctx.organization.id,
      action: "booking.no_show_charged",
      entityType: "booking",
      entityId: booking.id,
      metadata: { amount_pence: amountPence, payment_intent: intent.id },
    });

    revalidatePath(`/staff/bookings/${bookingId}`);
    return { success: true, amountPence };
  } catch (err) {
    // Declines (insufficient funds, expired/blocked card) land here — record
    // the failure so staff see why and can chase by other means.
    const reason = err instanceof Error ? err.message : "Charge failed";
    // Stripe answered, so no money moved and staff may try again. With no answer
    // the fee may have been taken: keep the claim rather than risk a second one.
    const refused = !!(err as { statusCode?: number }).statusCode && (err as { statusCode: number }).statusCode < 500;
    const message = refused ? reason : NO_SHOW_UNCONFIRMED;
    await admin
      .from("bookings")
      .update({
        no_show_charge_error: message.slice(0, 300),
        ...(refused && { no_show_charged_at: null, no_show_charge_amount_pence: null }),
      })
      .eq("id", booking.id);
    await logAudit({
      organizationId: ctx.organization.id,
      action: "booking.no_show_charge_failed",
      entityType: "booking",
      entityId: booking.id,
      metadata: { amount_pence: amountPence, error: message.slice(0, 200) },
    });
    revalidatePath(`/staff/bookings/${bookingId}`);
    return { error: refused ? `Charge failed: ${message}` : message };
  }
}

const VISIT_HAS_NO_BAY = "This inspection is at the seller's address, so it doesn't use a bay.";

export type AssignBayResult = { error: string } | { success: true };

export async function assignBay(bookingId: string, bayId: string | null): Promise<AssignBayResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  if (bayId) {
    const { data: bay } = await admin
      .from("bays")
      .select("id")
      .eq("id", bayId)
      .eq("location_id", ctx.location.id)
      .maybeSingle();
    if (!bay) return { error: "Bay not found at this location." };

    // Load this booking's window to check overlap on the chosen bay.
    const { data: thisBooking } = await admin
      .from("bookings")
      .select("scheduled_at, duration_minutes, visit_postcode")
      .eq("id", bookingId)
      .eq("location_id", ctx.location.id)
      .maybeSingle();
    if (!thisBooking) return { error: "Booking not found." };
    if (thisBooking.visit_postcode) return { error: VISIT_HAS_NO_BAY };

    const free = await isBayFreeAt({
      locationId: ctx.location.id,
      bayId,
      scheduledAt: thisBooking.scheduled_at,
      durationMinutes: thisBooking.duration_minutes ?? 60,
      excludeBookingId: bookingId,
    });
    if (!free) {
      return { error: "That bay is already booked for an overlapping time." };
    }
  }

  const { error } = await admin
    .from("bookings")
    .update({ bay_id: bayId })
    .eq("id", bookingId)
    .eq("location_id", ctx.location.id);

  if (error) return { error: error.message };

  revalidatePath(`/staff/bookings/${bookingId}`);
  revalidatePath("/staff");
  return { success: true };
}

export type AssignTechnicianResult = { error: string } | { success: true };

// Validate that a candidate assignee is actually staff at this location/org,
// so an owner can't assign a user from another tenant. Shared by booking + job.
async function isAssignableStaff(
  userId: string,
  locationId: string,
  organizationId: string,
): Promise<boolean> {
  const staff = await listLocationStaff(locationId, organizationId);
  return staff.some((s) => s.id === userId);
}

export async function assignBookingTechnician(
  bookingId: string,
  userId: string | null,
): Promise<AssignTechnicianResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  if (userId && !(await isAssignableStaff(userId, ctx.location.id, ctx.organization.id))) {
    return { error: "Staff member not found at this location." };
  }

  const { error } = await admin
    .from("bookings")
    .update({ assigned_to: userId })
    .eq("id", bookingId)
    .eq("location_id", ctx.location.id);
  if (error) return { error: error.message };

  await logAudit({
    organizationId: ctx.organization.id,
    actorUserId: ctx.user.id,
    actorEmail: ctx.user.email ?? null,
    action: "booking.assign",
    entityType: "booking",
    entityId: bookingId,
    metadata: { assigned_to: userId },
  });

  revalidatePath(`/staff/bookings/${bookingId}`);
  revalidatePath("/staff/bookings");
  revalidatePath("/staff");
  return { success: true };
}

export async function deleteBooking(bookingId: string): Promise<UpdateBookingStatusResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data: booking } = await admin
    .from("bookings")
    .select("status, scheduled_at, customer_id, vehicle_id")
    .eq("id", bookingId)
    .eq("location_id", ctx.location.id)
    .maybeSingle();
  if (!booking) return { error: "Booking not found." };
  // The booking is the only record of a payment that has no invoice.
  const refund = await onlinePaymentToRefund(admin, bookingId);
  if (refund) return { error: `The customer paid ${refund.amount} online for this booking. Refund it before you delete it.` };

  const { error } = await admin
    .from("bookings")
    .delete()
    .eq("id", bookingId)
    .eq("location_id", ctx.location.id);

  if (error) return { error: error.message };
  await logAudit({
    organizationId: ctx.organization.id,
    action: "booking.delete",
    entityType: "booking",
    entityId: bookingId,
    metadata: booking,
  });

  revalidatePath("/staff/bookings");
  redirect("/staff/bookings");
}

export type MoveBookingResult = { error: string } | { timeWarning: string } | { success: true };

// Drag-to-reschedule/resize from the shared bay timeline (UX review §1d
// follow-up, #491). One action moves time, bay and/or duration with the same
// guards the create/assign paths use. Time/bay changes need a still-scheduled
// booking; a duration resize is also allowed while work is in progress.
export async function moveBooking(args: {
  bookingId: string;
  /** Naive local "YYYY-MM-DDTHH:mm" — same shape createBooking accepts. */
  scheduledAt?: string;
  /** undefined = keep current bay; null = move to unassigned. */
  bayId?: string | null;
  durationMinutes?: number;
  /** Tell the customer, if the time changes. */
  notifyCustomer?: boolean;
  /** Staff have seen the warning about this time, and want it anyway. */
  confirmTime?: boolean;
}): Promise<MoveBookingResult> {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "bookings")) return { error: "Permission denied." };
  const admin = createAdminClient();

  const { data } = await admin
    .from("bookings")
    .select("id, status, scheduled_at, duration_minutes, bay_id, visit_postcode, visit_travel_minutes")
    .eq("id", args.bookingId)
    .eq("location_id", ctx.location.id)
    .maybeSingle();
  const booking = data as {
    id: string;
    status: string;
    scheduled_at: string;
    duration_minutes: number | null;
    bay_id: string | null;
    visit_postcode: string | null;
    visit_travel_minutes: number | null;
  } | null;
  if (!booking) return { error: "Booking not found." };
  if (booking.visit_postcode && args.bayId) return { error: VISIT_HAS_NO_BAY };

  const movesTimeOrBay = args.scheduledAt !== undefined || args.bayId !== undefined;
  if (movesTimeOrBay && booking.status !== "scheduled") {
    return { error: "Only scheduled bookings can be moved." };
  }
  if (!movesTimeOrBay && booking.status !== "scheduled" && booking.status !== "in_progress") {
    return { error: "This booking can no longer be changed." };
  }

  const duration = args.durationMinutes ?? booking.duration_minutes ?? 60;
  if (!Number.isInteger(duration) || duration < 15 || duration > 720) {
    return { error: "Duration must be between 15 minutes and 12 hours." };
  }

  let scheduledIso = booking.scheduled_at;
  if (args.scheduledAt !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(args.scheduledAt)) {
      return { error: "Invalid date/time." };
    }
    scheduledIso = ukInstant(args.scheduledAt).toISOString();
  }

  if (booking.visit_postcode) {
    const { settings } = await loadVisitBranch(admin, ctx.location.id);
    const free = await visitSlotFree({
      locationId: ctx.location.id,
      scheduledAt: scheduledIso,
      durationMinutes: duration,
      travelMinutes: booking.visit_travel_minutes ?? 0,
      atOnce: settings.atOnce,
      excludeBookingId: booking.id,
    });
    if (!free) return { error: ALREADY_OUT };
  }

  const targetBay = args.bayId === undefined ? booking.bay_id : args.bayId;
  if (targetBay) {
    const { data: bay } = await admin
      .from("bays")
      .select("id")
      .eq("id", targetBay)
      .eq("location_id", ctx.location.id)
      .maybeSingle();
    if (!bay) return { error: "Bay not found at this location." };
    const free = await isBayFreeAt({
      locationId: ctx.location.id,
      bayId: targetBay,
      scheduledAt: scheduledIso,
      durationMinutes: duration,
      excludeBookingId: booking.id,
    });
    if (!free) return { error: "That bay is already booked for an overlapping time." };
  }

  const timeChanged = +new Date(scheduledIso) !== +new Date(booking.scheduled_at);
  if (args.scheduledAt !== undefined && timeChanged && !args.confirmTime) {
    const timeWarning = await timeWarningFor(admin, ctx.location, {
      scheduledAt: args.scheduledAt,
      durationMinutes: duration,
      isVisit: !!booking.visit_postcode,
      excludeBookingId: booking.id,
    });
    if (timeWarning) return { timeWarning };
  }

  const { error } = await admin
    .from("bookings")
    .update({
      scheduled_at: scheduledIso,
      bay_id: targetBay,
      duration_minutes: duration,
      // The customer confirmed the old time, not this one.
      ...(timeChanged && { confirmed_at: null, confirmation_sent_at: null, reschedule_requested_at: null }),
    })
    .eq("id", booking.id)
    .eq("location_id", ctx.location.id);
  if (error) return { error: error.message };
  if (args.notifyCustomer && timeChanged) after(tellCustomer(booking.id, "moved"));

  await logAudit({
    organizationId: ctx.organization.id,
    action: "booking.move",
    entityType: "booking",
    entityId: booking.id,
    metadata: {
      from: { scheduled_at: booking.scheduled_at, bay_id: booking.bay_id, duration_minutes: booking.duration_minutes },
      to: { scheduled_at: scheduledIso, bay_id: targetBay, duration_minutes: duration },
    },
  });

  revalidatePath("/staff/bookings");
  revalidatePath(`/staff/bookings/${booking.id}`);
  revalidatePath("/staff");
  return { success: true };
}
