import { isCronAuthorized } from "@/lib/cron/auth";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/all-rows";
import { recordCronRun } from "@/lib/platform/cron-runs";
import { sendEmail, tenantBookingUrl } from "@/lib/email";
import { sendSms } from "@/lib/sms";
import { sendWhatsApp } from "@/lib/whatsapp";
import { draftReminderEmailTemplate, draftSmsReminderTemplate } from "@/lib/ai-messages";
import {
  renderReminderTemplate,
  isUsableReminderTemplate,
  fallbackReminderEmailTemplate,
  fallbackSmsReminderTemplate,
  combinedReminder,
  reminderName,
} from "@/lib/reminder-templates";
import { garageLabel, addressOneLine } from "@/lib/garage-identity";
import { isPrelive } from "@/lib/prelive";
import { recordHeld, type HeldRow } from "@/lib/held-comms";
import { firstRunCap } from "@/lib/first-run";
import { CHANNELS, reminderChannels, type Channel } from "@/lib/preferred-channel";
import { bookedWork, fetchVehicleBookings, type VehicleBooking } from "@/lib/booked-work";

// Runs daily at 09:00 UTC via Vercel Cron (configured in vercel.json).
// Finds the vehicles with an MOT, service or road tax due within
// REMIND_DAYS_BEFORE days, skips what the car is already booked in for and the
// channels that sent the same reminder type within DEDUP_DAYS, then sends each
// customer one message by email/SMS/WhatsApp. One thing due gets a
// Claude-drafted template (one per location/type/channel kind, not per
// customer); several things, or a car already coming in, get combinedReminder.
export const runtime = "nodejs";
export const maxDuration = 60;

const REMIND_DAYS_BEFORE_DEFAULT = 30;
const DEDUP_DAYS = 30;
// Customers processed in parallel per location. Drafting moved to per-location
// templates, so a customer only costs their channel sends now — but stay modest
// enough not to hammer Resend/Twilio.
const CUSTOMER_CONCURRENCY = 8;
// Stop starting new work this far into the run and report `truncated` instead
// of dying silently at maxDuration mid-loop. Dedup lets the next hourly tick
// resume exactly where this run stopped.
const DEADLINE_MS = 50_000;

const REMINDERS = {
  mot: { task: "mot_reminders", column: "mot_expiry", label: "MOT", held: "mot_reminder" },
  service: { task: "service_reminders", column: "service_due", label: "service", held: "service_reminder" },
  tax: { task: "tax_reminders", column: "tax_due_date", label: "road tax", held: "tax_reminder" },
} as const;
type ReminderType = keyof typeof REMINDERS;

type TaskRow = { enabled: boolean; settings: Record<string, unknown> };

async function getTaskConfig(
  admin: ReturnType<typeof createAdminClient>,
  locationId: string,
  taskType: string,
): Promise<TaskRow> {
  const { data, error } = await admin
    .from("scheduled_tasks")
    .select("enabled, settings")
    .eq("location_id", locationId)
    .eq("task_type", taskType)
    .maybeSingle();
  // Not the defaults: they would send for a branch that switched this off.
  if (error) throw new Error(`scheduled tasks: ${error.message}`);
  return data ?? { enabled: true, settings: {} };
}

type VehicleRow = {
  id: string;
  registration: string;
  make: string | null;
  model: string | null;
  year: number | null;
  mot_expiry: string | null;
  service_due: string | null;
  tax_due_date: string | null;
  customer: {
    id: string;
    full_name: string | null;
    email: string | null;
    phone: string | null;
    preferred_channel: string | null;
  } | null;
};

type Customer = NonNullable<VehicleRow["customer"]>;

type DueReminder = {
  vehicle: VehicleRow;
  type: ReminderType;
  dueDate: string;
  formattedDate: string;
  /** Coming in for something else before this is due. */
  booking: VehicleBooking | null;
  todo: Channel[];
};

type LocationRow = {
  id: string;
  slug: string;
  name: string;
  address: string | null;
  live_at: string | null;
  first_run_cap: number | null;
  chase_prelive_debt: boolean | null;
  organization: {
    id: string;
    slug: string;
    name: string;
    phone: string | null;
    ai_brief: string | null;
  } | null;
};

// One dedup query per location instead of one per vehicle × type × channel.
// Returns the set of "vehicleId:type:channel" combos already sent since the
// cutoff. (The old per-row .maybeSingle() lookup also broke once a vehicle had
// two sent rows for the same combo — multiple rows → error → null data →
// treated as "not sent" → re-send. A set over all rows has no such failure
// mode.)
async function fetchSentSet(
  admin: ReturnType<typeof createAdminClient>,
  vehicleIds: string[],
  dedupCutoff: Date,
): Promise<Set<string>> {
  const sent = new Set<string>();
  // In batches: the ids go in the request's URL, which has a size limit.
  for (let i = 0; i < vehicleIds.length; i += 100) {
    const { data, error } = await admin
      .from("reminders")
      .select("vehicle_id, type, channel")
      .in("vehicle_id", vehicleIds.slice(i, i + 100))
      .eq("status", "sent")
      .gte("sent_at", dedupCutoff.toISOString());
    // Without this list everyone would be reminded again.
    if (error) throw new Error(`reminders: ${error.message}`);
    for (const r of data ?? []) sent.add(`${r.vehicle_id}:${r.type}:${r.channel}`);
  }
  return sent;
}

// The channels still to use for one reminder. A customer with a preferred
// channel needs nothing more once any of them has gone out.
function channelsToSend(customer: Customer, allowed: string[], alreadySent: (c: Channel) => boolean) {
  const { channels, onlyOne } = reminderChannels(customer, allowed);
  const done = channels.filter(alreadySent).length;
  return { onlyOne, done, todo: onlyOne && done > 0 ? [] : channels.filter((c) => !alreadySent(c)) };
}

// Insert a reminders row and make a failure loud. A silently failed insert is
// worse than a failed send: the next run can't see the reminder went out and
// re-sends it (this is exactly what happened before the
// 20260609160000_reminders_channels_fix migration widened the check
// constraints).
async function insertReminder(
  admin: ReturnType<typeof createAdminClient>,
  row: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin.from("reminders").insert(row);
  if (error) {
    console.error("[cron/reminders] insert failed", {
      vehicle_id: row.vehicle_id,
      type: row.type,
      channel: row.channel,
      error: error.message,
    });
  }
}

// Minimal worker pool: run fn over items with at most `limit` in flight.
// fn must not throw — callers wrap their body in try/catch and record failures.
async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i]);
      }
    }),
  );
}

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (!isCronAuthorized(authHeader)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const filterLocationId = searchParams.get("location_id");
  // One or more, comma separated: the tick asks for all that are due at once.
  const filterTaskTypes = searchParams.get("task_type")?.split(",");

  const admin = createAdminClient();

  const now = new Date();
  const dedupCutoff = new Date(now);
  dedupCutoff.setDate(dedupCutoff.getDate() - DEDUP_DAYS);
  const todayStr = now.toISOString().split("T")[0];

  const wanted = (Object.keys(REMINDERS) as ReminderType[]).filter(
    (t) => !filterTaskTypes || filterTaskTypes.includes(REMINDERS[t].task),
  );

  let locationsQuery = admin
    .from("locations")
    .select("id, slug, name, address, live_at, first_run_cap, chase_prelive_debt, organization:organizations!organization_id(id, slug, name, phone, ai_brief)");
  if (filterLocationId) locationsQuery = locationsQuery.eq("id", filterLocationId);

  const { data: locations, error: locationsError } = await locationsQuery.returns<LocationRow[]>();
  if (locationsError) throw new Error(`locations: ${locationsError.message}`);

  const __t0 = Date.now();
  const results = { sent: 0, skipped: 0, booked: 0, prelive: 0, held: 0, deferred: 0, failed: 0, truncated: false, errors: [] as string[] };
  const outOfTime = () => Date.now() - __t0 > DEADLINE_MS;
  // Holds for prelive branches, flushed once at the end of the run (#586).
  const held: HeldRow[] = [];

  for (const location of locations ?? []) {
    if (outOfTime()) {
      results.truncated = true;
      break;
    }

    // Prelive branches (#585) send nothing unattended. The selection work still
    // runs so the Go-live screen can say exactly what is waiting (#586) — we
    // stop at the send, before any AI drafting, and write nothing to the
    // `reminders` dedup table.
    const prelive = isPrelive(location);

    // First-run cap (#587): for the branch's first 24 hours live, only this
    // many customer-facing messages leave in one run. Nothing is marked sent
    // beyond it, so the remainder is picked up by the next run rather than
    // dropped. Null outside the window or when the branch has no cap set.
    const capForRun = firstRunCap(location);
    let capUsed = 0;
    const capReached = () => capForRun !== null && capUsed >= capForRun;

    const org = location.organization;
    const orgName = org?.name ?? location.name;
    // Name the *branch* in the reminder (not just the org/brand) so a multi-
    // location customer knows where to come — and append the branch address.
    const garageName = garageLabel({ orgName, locationName: location.name });
    const addrLine = addressOneLine(location.address);
    const locationFooter = addrLine ? `\n\n📍 ${addrLine}` : "";
    const bookingUrl = tenantBookingUrl(org?.slug ?? location.slug);
    const bookingCta = { url: bookingUrl, label: "Book your appointment" };
    const smsWithLink = (body: string) => `${body}${addrLine ? `\n📍 ${addrLine}` : ""}\nBook: ${bookingUrl}`;

    // Automated (cron) AI drafts — attributed to the location; the overview
    // view derives the org from location_id. No user (system-run).
    const aiCtx = { locationId: location.id, feature: "reminder_auto" };

    // One Claude template per (channel kind, type) for this location, with
    // customer details substituted per vehicle below. Cached as promises so
    // concurrent workers don't race N identical draft calls. Never
    // rejects — an unusable or failed draft falls back to the static template.
    const templateCache = new Map<string, Promise<string>>();
    const getTemplate = (kind: "email" | "short", reminderType: "mot" | "service"): Promise<string> => {
      const key = `${kind}:${reminderType}`;
      let promise = templateCache.get(key);
      if (!promise) {
        promise = (async () => {
          try {
            const draft = kind === "email"
              ? await draftReminderEmailTemplate({ garageName, reminderType, aiBrief: org?.ai_brief ?? null }, aiCtx)
              : await draftSmsReminderTemplate({ garageName, reminderType, aiBrief: org?.ai_brief ?? null }, aiCtx);
            if (isUsableReminderTemplate(draft)) return draft;
          } catch {
            // fall through to the static template
          }
          return kind === "email"
            ? fallbackReminderEmailTemplate(reminderType, garageName)
            : fallbackSmsReminderTemplate(reminderType, garageName);
        })();
        templateCache.set(key, promise);
      }
      return promise;
    };

    const settings = new Map<ReminderType, { days: number; channels: string[] }>();
    const configs = await Promise.all(wanted.map((type) => getTaskConfig(admin, location.id, REMINDERS[type].task)));
    for (const [i, type] of wanted.entries()) {
      const { enabled, settings: chosen } = configs[i];
      if (!enabled) continue;
      const channels = (chosen.channels as string[]) ?? CHANNELS;
      settings.set(type, {
        days: (chosen.remind_days_before as number) ?? REMIND_DAYS_BEFORE_DEFAULT,
        // No road tax message is written for WhatsApp.
        channels: type === "tax" ? channels.filter((c) => c !== "whatsapp") : channels,
      });
    }
    if (settings.size === 0) continue;

    // Route by the customer's HOME branch (preferred_location_id), not the
    // vehicle's servicing branch (location_id). A customer with vehicles
    // serviced at several branches would otherwise get one reminder per
    // branch; this guarantees a single reminder, sent from (and branded as)
    // their home branch. !inner so the home-branch filter excludes the parent.
    const dueSoon = [...settings].map(([type, { days }]) => {
      const windowEnd = new Date(now);
      windowEnd.setDate(windowEnd.getDate() + days);
      const { column } = REMINDERS[type];
      return `and(${column}.gte.${todayStr},${column}.lte.${windowEnd.toISOString().split("T")[0]})`;
    });
    const vehicles = await allRows<VehicleRow>((from, to) =>
      admin
        .from("vehicles")
        .select("id, registration, make, model, year, mot_expiry, service_due, tax_due_date, customer:customers!inner(id, full_name, email, phone, preferred_channel)")
        .eq("customer.preferred_location_id", location.id)
        // Sandbox rows never trigger comms (belt over the @demo.invalid braces).
        .eq("is_demo", false)
        .or(dueSoon.join(","))
        .order("mot_expiry")
        .order("service_due")
        .order("id")
        .range(from, to),
    );
    const vehicleIds = vehicles.map((v) => v.id);
    const [sentSet, bookings] = await Promise.all([
      fetchSentSet(admin, vehicleIds, dedupCutoff),
      fetchVehicleBookings(admin, vehicleIds, now),
    ]);

    const byCustomer = new Map<string, { customer: Customer; onlyOne: boolean; due: DueReminder[] }>();
    for (const vehicle of vehicles) {
      const customer = vehicle.customer;
      if (!customer) continue;
      const visits = bookings.get(vehicle.id) ?? [];
      const booked = bookedWork(visits);

      for (const [type, { days, channels }] of settings) {
        const dueDate = vehicle[REMINDERS[type].column];
        if (!dueDate) continue;
        const daysUntilDue = Math.ceil((new Date(dueDate).getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        if (daysUntilDue < 0 || daysUntilDue > days) continue;
        if (type !== "tax" && booked[type]) {
          results.booked++;
          continue;
        }

        const { todo, done, onlyOne } = channelsToSend(customer, channels, (channel) =>
          sentSet.has(`${vehicle.id}:${type}:${channel}`),
        );
        results.skipped += done;
        if (todo.length === 0) continue;

        const entry = byCustomer.get(customer.id) ?? { customer, onlyOne, due: [] };
        entry.due.push({
          vehicle,
          type,
          dueDate,
          formattedDate: new Date(dueDate).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
          booking: type === "tax" ? null : (visits.find((b) => b.here || b.at.slice(0, 10) <= dueDate) ?? null),
          todo,
        });
        byCustomer.set(customer.id, entry);
      }
    }

    // What one channel says about everything it still has to cover.
    const compose = async (customer: Customer, due: DueReminder[], isEmail: boolean) => {
      const firstName = customer.full_name?.split(" ")[0] ?? "there";
      const describe = (v: VehicleRow) => [v.year, v.make, v.model].filter(Boolean).join(" ") || v.registration;
      const [{ vehicle, type, formattedDate, booking }] = due;

      if (due.length > 1 || booking) {
        const message = combinedReminder({
          firstName,
          garageName,
          garagePhone: org?.phone ?? null,
          items: due.map((d) => ({
            label: REMINDERS[d.type].label,
            registration: d.vehicle.registration,
            vehicle: describe(d.vehicle),
            dueDate: d.dueDate,
            booking: d.booking,
          })),
        });
        const text = isEmail
          ? message.email + locationFooter
          : message.toBook
            ? smsWithLink(message.short)
            : `${message.short}${addrLine ? `\n📍 ${addrLine}` : ""}`;
        return { subject: message.subject, text, cta: message.toBook ? bookingCta : undefined };
      }

      if (type === "tax") {
        const text = isEmail
          ? `Hi ${firstName},\n\nThis is a friendly reminder that the road tax for your vehicle ${vehicle.registration} is due on ${formattedDate}.\n\nYou can renew online at gov.uk/renew-vehicle-tax or at your local Post Office.\n\nThank you,\n${garageName}${locationFooter}`
          : `Hi ${firstName}, your road tax for ${vehicle.registration} is due ${formattedDate}. Renew at gov.uk/renew-vehicle-tax.${addrLine ? `\n${garageName}, ${addrLine}` : ""}\nGarage: ${bookingUrl}`;
        return { subject: `Road tax reminder — ${vehicle.registration} due ${formattedDate}`, text, cta: bookingCta };
      }

      const text = renderReminderTemplate(await getTemplate(isEmail ? "email" : "short", type), {
        firstName,
        vehicle: describe(vehicle),
        registration: vehicle.registration,
        dueDate: formattedDate,
      });
      return {
        subject: `${reminderName(type)} reminder — ${vehicle.registration} due ${formattedDate}`,
        text: isEmail ? text + locationFooter : smsWithLink(text),
        cta: bookingCta,
      };
    };

    await mapPool([...byCustomer.values()], CUSTOMER_CONCURRENCY, async ({ customer, onlyOne, due }) => {
      if (outOfTime()) {
        results.truncated = true;
        return;
      }

      // Held: record what this customer WOULD get and move on — before any
      // template drafting, so a prelive branch costs no AI spend.
      if (prelive) {
        for (const { vehicle, type, formattedDate } of due) {
          held.push({
            locationId: location.id,
            kind: REMINDERS[type].held,
            customerId: customer.id,
            refTable: "vehicles",
            refId: vehicle.id,
            summary: `${vehicle.registration} — ${REMINDERS[type].label} due ${formattedDate}${customer.full_name ? ` (${customer.full_name})` : ""}`,
          });
          results.prelive++;
        }
        return;
      }

      // First-run cap reached: leave this one for the next run. Counted so
      // the run reports what it deferred rather than looking idle.
      if (capReached()) {
        results.deferred++;
        return;
      }
      // Past the gates — this customer is getting a message this run.
      capUsed++;

      let left = due;
      for (const channel of reminderChannels(customer, [...CHANNELS]).channels) {
        const batch = left.filter((d) => d.todo.includes(channel));
        if (batch.length === 0) continue;

        const isEmail = channel === "email";
        const { subject, text, cta } = await compose(customer, batch, isEmail);
        const result = isEmail
          ? await sendEmail({ to: customer.email!, organizationId: location.organization?.id, locationId: location.id, subject, text, cta })
          : await (channel === "sms" ? sendSms : sendWhatsApp)({ organizationId: location.organization!.id, to: customer.phone!, body: text });

        // A row for each reminder in the message: that's what stops a repeat.
        for (const { vehicle, type } of batch) {
          await insertReminder(admin, {
            location_id: location.id,
            customer_id: customer.id,
            vehicle_id: vehicle.id,
            type,
            channel,
            recipient_email: isEmail ? customer.email : null,
            recipient_phone: isEmail ? null : customer.phone,
            subject,
            message_text: text,
            status: result.success ? "sent" : "failed",
            error_message: result.success ? null : result.error,
            resend_email_id: "messageId" in result ? result.messageId : null,
          });
        }

        if (result.success) {
          results.sent++;
          if (onlyOne) left = left.filter((d) => !batch.includes(d));
        } else {
          results.failed++;
          results.errors.push(`${batch.map((d) => `${d.vehicle.registration} (${d.type}/${channel})`).join(", ")}: ${result.error}`);
        }
      }
    });
  }

  results.held = await recordHeld(admin, held);

  console.log("[cron/reminders]", results);
  await recordCronRun(
    admin,
    "cron/reminders",
    results.failed === 0,
    Date.now() - __t0,
    `sent ${results.sent}, failed ${results.failed}${results.truncated ? ", truncated (resumes next tick)" : ""}`,
  );
  return NextResponse.json({ success: true, ...results });
}
