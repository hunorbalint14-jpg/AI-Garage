import { e164 } from "@/lib/phone";
import type Anthropic from "@anthropic-ai/sdk";
import { createAdminClient } from "@/lib/supabase/admin";
import { bayCapacityAt, bookSlot, holdsBayFilter } from "@/lib/bay-availability";
import { createStaffNotification } from "@/lib/staff-notifications";
import { logAudit } from "@/lib/audit";
import { candidateSlots, freeSlots, formatSlotLabel, type SlotBooking } from "./slots";
import { resolveCallerVehicle } from "./vehicle";
import { findOrAddBuyersCar } from "@/lib/vehicle-owner";
import { loadVisitBranch } from "@/lib/visit-fee";
import { BUYER_TERMS, motWarning } from "@/lib/pre-purchase";
import { normalizeRegistration, validateRegistration } from "@/lib/registration";
import {
  resolveHoursForDate,
  formatWeeklySummary,
  APP_TZ,
  type WeeklyHours,
  type SpecialHours,
  ukInstant,
} from "@/lib/business-hours";

// Tool surface for the receptionist agent. Every tool returns a plain string
// — the model reads it like a colleague's note. Tools never throw; failures
// come back as text the model can apologise around.

export const RECEPTIONIST_TOOLS: Anthropic.Tool[] = [
  {
    name: "list_services",
    description:
      "List the services this garage offers, with prices and durations. Use before quoting a price.",
    input_schema: { type: "object" as const, properties: {}, required: [] },
  },
  {
    name: "check_availability",
    description:
      "Get the free appointment slots for a date (YYYY-MM-DD). Only offer customers times returned by this tool.",
    input_schema: {
      type: "object" as const,
      properties: {
        date: { type: "string", description: "The date to check, YYYY-MM-DD" },
      },
      required: ["date"],
    },
  },
  {
    name: "create_booking",
    description:
      "Book the customer in. Only call after they have confirmed a specific slot returned by check_availability, given their name, and chosen a service.",
    input_schema: {
      type: "object" as const,
      properties: {
        full_name: { type: "string", description: "Customer's full name" },
        service_id: { type: "string", description: "Service id from list_services" },
        scheduled_at: {
          type: "string",
          description: "Confirmed slot start time, ISO 8601 (from check_availability)",
        },
        registration: {
          type: "string",
          description: "Vehicle registration, if given. Required for an inspection of a car they want to buy.",
        },
        buyer_agreed: {
          type: "boolean",
          description: `Only for an inspection of a car they want to buy. True only once you have asked, and they have said yes to both: (1) "${BUYER_TERMS.sellerAgreed}" (2) "${BUYER_TERMS.goAhead}"`,
        },
      },
      required: ["full_name", "service_id", "scheduled_at"],
    },
  },
  {
    name: "hand_off",
    description:
      "Hand the conversation to a human at the garage. Use when the customer asks for something you can't do (complex diagnostics, complaints, pricing you can't find), asks for a person, or seems frustrated.",
    input_schema: {
      type: "object" as const,
      properties: {
        reason: { type: "string", description: "One line on why you're handing off" },
      },
      required: ["reason"],
    },
  },
];

export type ToolContext = {
  locationId: string;
  organizationId: string;
  conversationId: string;
  customerPhone: string;
  /** Per-weekday opening hours (minutes from midnight). */
  weekly: WeeklyHours;
  /** Upcoming one-off date overrides. */
  specialHours: SpecialHours[];
};

export type ToolOutcome = {
  result: string;
  bookingId?: string;
  handedOff?: boolean;
};

export async function executeReceptionistTool(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  try {
    switch (name) {
      case "list_services":
        return { result: await listServices(ctx) };
      case "check_availability":
        return { result: await checkAvailability(String(input.date ?? ""), ctx) };
      case "create_booking":
        return await createBooking(input, ctx);
      case "hand_off":
        return await handOff(String(input.reason ?? "Customer asked for a person"), ctx);
      default:
        return { result: `Unknown tool: ${name}` };
    }
  } catch (err) {
    console.error("[receptionist] tool failed", { name, err });
    return { result: "That didn't work just now — apologise and offer to have the garage call back." };
  }
}

// A visit needs the seller's address and a fee fixed before paying, so staff arrange it.
const ARRANGE_VISIT =
  "Don't book it and don't give a call-out fee. Ask for the car's registration, roughly where it is and which day suits them, then hand_off with those in the reason so the garage can arrange the visit.";

async function listServices(ctx: ToolContext): Promise<string> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("services")
    .select("id, name, category, price, duration_minutes, pre_purchase")
    .eq("location_id", ctx.locationId)
    .eq("active", true)
    .order("name");
  type Row = { id: string; name: string; category: string; price: number | null; duration_minutes: number | null; pre_purchase: boolean };
  const rows = (data ?? []) as Row[];
  if (rows.length === 0) return "No services are listed — hand off to the garage for pricing.";
  const place = rows.some((r) => r.pre_purchase) ? (await loadVisitBranch(admin, ctx.locationId)).settings.place : "garage";
  const placeNote = {
    garage: "The car has to be brought to the garage.",
    seller: `We only do these where the seller has the car, for a call-out fee. ${ARRANGE_VISIT}`,
    both: `Ask if they want it at the garage, which you can book, or where the seller has the car, for a call-out fee. If it's at the seller's: ${ARRANGE_VISIT}`,
  }[place];
  return rows
    .map(
      (s) =>
        `${s.name} (id: ${s.id}) — ${s.price != null ? `£${Number(s.price).toFixed(2)}` : "price on request"}, ~${s.duration_minutes ?? 60} min${s.pre_purchase ? ` — only for someone buying a car they don't own yet. ${placeNote}` : ""}`,
    )
    .join("\n");
}

async function checkAvailability(date: string, ctx: ToolContext): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Invalid date — use YYYY-MM-DD.";
  const resolved = resolveHoursForDate(ctx.weekly, ctx.specialHours, date);
  if (!resolved.open || !resolved.hours) {
    return `Closed on ${date} — our hours are ${formatWeeklySummary(ctx.weekly)}. Offer an open day.`;
  }
  const candidates = candidateSlots(date, resolved.hours.open, resolved.hours.close);
  if (candidates.length === 0) return `No bookable times left on ${date}.`;

  const admin = createAdminClient();
  const dayStart = ukInstant(`${date}T00:00`);
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  const [{ count: bayCount }, { data: bookings }] = await Promise.all([
    admin.from("bays").select("id", { count: "exact", head: true }).eq("location_id", ctx.locationId),
    admin
      .from("bookings")
      .select("scheduled_at, duration_minutes, bay_id")
      .eq("location_id", ctx.locationId)
      .or(holdsBayFilter())
      .gte("scheduled_at", new Date(dayStart.getTime() - 8 * 60 * 60 * 1000).toISOString())
      .lt("scheduled_at", dayEnd.toISOString()),
  ]);

  const free = freeSlots(candidates, (bookings ?? []) as SlotBooking[], bayCount ?? 0);
  if (free.length === 0) return `Fully booked on ${date} — try another day.`;
  return free.map((s) => `${formatSlotLabel(s)} (iso: ${s.toISOString()})`).join("\n");
}

const SLOT_FILLED = "That slot just filled up — call check_availability again and offer alternatives.";

async function createBooking(
  input: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const fullName = String(input.full_name ?? "").trim();
  const serviceId = String(input.service_id ?? "").trim();
  const scheduledAt = String(input.scheduled_at ?? "").trim();
  const at = ukInstant(scheduledAt);
  const registration = String(input.registration ?? "").trim().replace(/\s+/g, "").toUpperCase() || null;
  if (!fullName || !serviceId || !scheduledAt || isNaN(at.getTime())) {
    return { result: "Missing or invalid booking details — confirm name, service, and slot first." };
  }

  const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone: APP_TZ }).format(at);
  if (!resolveHoursForDate(ctx.weekly, ctx.specialHours, dateKey).open) {
    return { result: `We're closed then (our hours: ${formatWeeklySummary(ctx.weekly)}). Offer a day we're open.` };
  }

  const admin = createAdminClient();
  const { data: service } = await admin
    .from("services")
    .select("id, name, category, duration_minutes, pre_purchase")
    .eq("id", serviceId)
    .eq("location_id", ctx.locationId)
    .maybeSingle();
  if (!service) return { result: "That service id doesn't exist — call list_services again." };
  const buyersCar = (service as { pre_purchase: boolean }).pre_purchase ? normalizeRegistration(registration ?? "") : null;
  if (buyersCar !== null) {
    if ((await loadVisitBranch(admin, ctx.locationId)).settings.place === "seller") {
      return { result: `Not booked: we only do these inspections where the seller has the car. ${ARRANGE_VISIT}` };
    }
    if (validateRegistration(buyersCar)) return { result: "Ask for the registration of the car they want to buy, then try again." };
    if (input.buyer_agreed !== true) {
      return {
        result: `Not booked yet. Ask them to agree to both of these, then call create_booking again with buyer_agreed: ${Object.values(BUYER_TERMS).join(" ")}`,
      };
    }
  }

  const duration = (service as { duration_minutes: number | null }).duration_minutes ?? 60;
  const capacity = await bayCapacityAt({
    locationId: ctx.locationId,
    scheduledAt: at.toISOString(),
    durationMinutes: duration,
  });
  if (!capacity.available) {
    return { result: SLOT_FILLED };
  }

  // Find-or-create the customer by phone (the one identity we trust here).
  const { data: onNumber } = await admin
    .from("customers")
    .select("id, full_name")
    .eq("organization_id", ctx.organizationId)
    .eq("phone_e164", e164(ctx.customerPhone))
    .order("created_at")
    .limit(10);
  const sharers = (onNumber ?? []) as { id: string; full_name: string | null }[];
  const named = sharers.find((c) => c.full_name?.trim().toLowerCase() === fullName.trim().toLowerCase());
  const sharedNumberNote =
    sharers.length > 1 && !named
      ? `\n${fullName} booked, but this number is on file for ${sharers.map((c) => c.full_name ?? "a customer with no name").join(" and ")}: check whose booking it is.`
      : "";
  let customerId = (named ?? sharers[0])?.id ?? null;
  if (!customerId) {
    const { data: created, error } = await admin
      .from("customers")
      .insert({ organization_id: ctx.organizationId, preferred_location_id: ctx.locationId, full_name: fullName, phone: ctx.customerPhone })
      .select("id")
      .single();
    if (error || !created) return { result: "Couldn't save the customer record — hand off to the garage." };
    customerId = (created as { id: string }).id;
  }

  const buyers = buyersCar
    ? await findOrAddBuyersCar(admin, { organizationId: ctx.organizationId, locationId: ctx.locationId, registration: buyersCar })
    : null;
  // Never reassigns an existing vehicle to the caller (AI Scan alert #36).
  const vehicle = buyers
    ? { vehicleId: buyers.id, onFileForSomeoneElse: false }
    : await resolveCallerVehicle(admin, {
        organizationId: ctx.organizationId,
        locationId: ctx.locationId,
        customerId,
        registration,
      });
  const vehicleId = vehicle.vehicleId;
  const bookingNotes = vehicle.onFileForSomeoneElse
    ? `Booked by AI receptionist. Caller gave registration ${registration}, which is on file for a different customer: confirm the vehicle with them.`
    : "Booked by AI receptionist";

  const booking = await bookSlot(admin, {
    location_id: ctx.locationId,
    customer_id: customerId,
    vehicle_id: vehicleId,
    service_id: serviceId,
    buyer_agreed_at: buyers ? new Date().toISOString() : null,
    scheduled_at: at.toISOString(),
    duration_minutes: duration,
    type: (service as { category: string }).category || "service",
    status: "scheduled",
    notes: bookingNotes + sharedNumberNote,
  });
  if (booking.full) return { result: SLOT_FILLED };
  if (booking.error !== undefined) return { result: "Booking insert failed — apologise and hand off to the garage." };
  const bookingId = booking.id;

  await admin
    .from("receptionist_conversations")
    .update({ customer_id: customerId, booking_id: bookingId, status: "completed" })
    .eq("id", ctx.conversationId);

  await logAudit({
    organizationId: ctx.organizationId,
    action: "receptionist.booking_created",
    entityType: "booking",
    entityId: bookingId,
    metadata: { conversation_id: ctx.conversationId, service: (service as { name: string }).name, scheduled_at: scheduledAt },
  });

  await createStaffNotification({
    userId: null,
    locationId: ctx.locationId,
    organizationId: ctx.organizationId,
    kind: "receptionist.booking",
    title: "AI receptionist booked an appointment",
    body: `${fullName} · ${(service as { name: string }).name} · ${formatSlotLabel(at)}`,
    href: `/staff/bookings/${bookingId}`,
    entityType: "booking",
    entityId: bookingId,
  });

  // Don't reveal that the plate belongs to someone else, just that the garage
  // will confirm the vehicle.
  const vehicleNote = vehicle.onFileForSomeoneElse
    ? " Tell them the garage will confirm the vehicle details before the appointment."
    : "";
  const motNote = buyers ? motWarning(buyers.mot_expiry, dateKey) : null;
  return {
    result: `Booked: ${(service as { name: string }).name} on ${formatSlotLabel(at)} for ${fullName}. Confirm this to the customer.${vehicleNote}${motNote ? ` Also tell them: ${motNote}` : ""}`,
    bookingId,
  };
}

async function handOff(reason: string, ctx: ToolContext): Promise<ToolOutcome> {
  const admin = createAdminClient();
  await admin
    .from("receptionist_conversations")
    .update({ status: "handed_off" })
    .eq("id", ctx.conversationId);

  await logAudit({
    organizationId: ctx.organizationId,
    action: "receptionist.handed_off",
    entityType: "receptionist_conversation",
    entityId: ctx.conversationId,
    metadata: { reason, customer_phone: ctx.customerPhone },
  });

  await createStaffNotification({
    userId: null,
    locationId: ctx.locationId,
    organizationId: ctx.organizationId,
    kind: "receptionist.handoff",
    title: "AI receptionist needs a human",
    body: `${ctx.customerPhone} — ${reason}`,
    href: "/staff/receptionist",
    entityType: "receptionist_conversation",
    entityId: ctx.conversationId,
  });

  return {
    result:
      "Handed off — tell the customer someone from the garage will get back to them shortly during opening hours.",
    handedOff: true,
  };
}
