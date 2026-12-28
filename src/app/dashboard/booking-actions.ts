"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentTenant } from "@/lib/tenant-data";
import { customerBelongsToUser } from "@/lib/customer-linking";
import { releaseCoverage } from "@/lib/service-plans";
import { onlinePaymentToRefund } from "@/lib/booking-refund";
import { tellCustomer, tellGarage } from "@/lib/booking-messages";
import { visitSlotFree } from "@/lib/bay-availability";
import { loadVisitBranch } from "@/lib/visit-fee";
import { checkLocationHoursAt } from "@/lib/location-hours-check";
import { ukInstant } from "@/lib/business-hours";

async function getCustomerAndBooking(bookingId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated." as string, customer: null, booking: null, org: null, location: null };

  const tenant = await getCurrentTenant();
  if (!tenant) return { error: "Garage not found.", customer: null, booking: null, org: null, location: null };

  const admin = createAdminClient();

  const { data: bookingRow } = await admin
    .from("bookings")
    .select("id, customer_id, scheduled_at, type, status, location_id, duration_minutes, visit_postcode, visit_address, visit_travel_minutes")
    .eq("id", bookingId)
    .maybeSingle();
  const booking = bookingRow as { id: string; customer_id: string | null; scheduled_at: string; type: string; status: string; location_id: string; duration_minutes: number | null; visit_postcode: string | null; visit_address: string | null; visit_travel_minutes: number | null } | null;
  if (!booking) return { error: "Not found.", customer: null, booking: null, org: null, location: null };

  // The booking's own branch, as long as it belongs to this garage.
  const { data: locationRow } = await admin
    .from("locations")
    .select("id, name, address, organization:organizations!organization_id(id, slug, name, phone)")
    .eq("id", booking.location_id)
    .eq("organization_id", tenant.organization.id)
    .maybeSingle();
  const location = locationRow as { id: string; name: string; address: string | null; organization: { id: string; slug: string; name: string; phone: string | null } | null } | null;
  if (!location?.organization) return { error: "Not found.", customer: null, booking: null, org: null, location: null };

  // Verify customer owns this booking (customers are org-scoped, not per-branch)
  const { data: customer } = await admin
    .from("customers")
    .select("id, full_name, email, phone, user_id")
    .eq("organization_id", location.organization.id)
    .eq("email", user.email ?? "")
    .maybeSingle();

  // Found by email; a record linked to a different account isn't this user's
  // (customer-linking rule, AI Scan alert #38).
  if (
    !customer ||
    !customerBelongsToUser(customer as { user_id: string | null }, user.id) ||
    booking.customer_id !== customer.id
  ) {
    return { error: "Not authorised.", customer: null, booking: null, org: null, location: null };
  }

  return { error: null, customer, booking, org: location.organization, location };
}

export type BookingActionResult = { error: string } | { success: true; refundDue?: string };

export async function cancelCustomerBooking(bookingId: string): Promise<BookingActionResult> {
  const { error, booking } = await getCustomerAndBooking(bookingId);
  if (error) return { error };

  if (booking!.status === "cancelled") return { error: "Already cancelled." };
  if (booking!.status === "complete") return { error: "Cannot cancel a completed appointment." };
  // Allowlist, not blocklist: once work starts (in_progress, no_show, or any
  // future status) self-serve cancellation would orphan the job on the
  // workshop side — the UI hides the buttons, but enforce it here too.
  if (booking!.status !== "scheduled") {
    return { error: "Work on this booking has already started — please call the garage to make changes." };
  }

  const admin = createAdminClient();
  const { data: cancelled, error: cancelError } = await admin
    .from("bookings")
    .update({ status: "cancelled" })
    .eq("id", bookingId)
    .eq("status", "scheduled")
    .select("id");
  if (cancelError || !cancelled?.length) return { error: "We couldn't cancel this booking. Please refresh the page and try again." };
  // Free any included-service allowance this booking reserved.
  await releaseCoverage(admin, bookingId);
  const refund = await onlinePaymentToRefund(admin, bookingId);

  after(tellCustomer(bookingId, "cancelled"));
  after(tellGarage(bookingId, "cancelled"));

  revalidatePath("/dashboard");
  return { success: true, ...(refund ? { refundDue: refund.amount } : {}) };
}

export async function rescheduleCustomerBooking(
  bookingId: string,
  newDateTime: string,
): Promise<BookingActionResult> {
  const { error, booking, location } = await getCustomerAndBooking(bookingId);
  if (error) return { error };

  if (booking!.status === "cancelled") return { error: "Cannot reschedule a cancelled booking." };
  if (booking!.status === "complete") return { error: "Cannot reschedule a completed appointment." };
  // Same allowlist as cancellation — no self-serve changes once work starts.
  if (booking!.status !== "scheduled") {
    return { error: "Work on this booking has already started — please call the garage to make changes." };
  }

  const newDate = ukInstant(newDateTime);
  if (isNaN(newDate.getTime())) return { error: "Invalid date." };

  const admin = createAdminClient();

  // Refuse a new time on a closed date or outside the branch's opening hours —
  // same rule as booking in the first place. newDateTime is the customer's
  // naive local datetime from the picker.
  const hoursCheck = await checkLocationHoursAt(
    admin,
    booking!.location_id,
    location?.name ?? "The garage",
    newDateTime,
  );
  if (hoursCheck.message) return { error: hoursCheck.message };

  if (booking!.visit_postcode) {
    const { settings } = await loadVisitBranch(admin, booking!.location_id);
    const free = await visitSlotFree({
      locationId: booking!.location_id,
      scheduledAt: newDate.toISOString(),
      durationMinutes: booking!.duration_minutes ?? 60,
      travelMinutes: booking!.visit_travel_minutes ?? 0,
      atOnce: settings.atOnce,
      excludeBookingId: bookingId,
    });
    if (!free) return { error: "We're already out on a visit then. Please pick another time." };
  }

  const { data: moved, error: moveError } = await admin
    .from("bookings")
    .update({ scheduled_at: newDate.toISOString() })
    .eq("id", bookingId)
    .eq("status", "scheduled")
    .select("id");
  if (moveError || !moved?.length) return { error: "We couldn't change this booking. Please refresh the page and try again." };

  after(tellCustomer(bookingId, "moved"));
  after(tellGarage(bookingId, "moved"));

  revalidatePath("/dashboard");
  return { success: true };
}
