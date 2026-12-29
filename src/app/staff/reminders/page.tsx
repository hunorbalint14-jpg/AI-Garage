import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/all-rows";
import { bookedWork, fetchVehicleBookings } from "@/lib/booked-work";
import { ReminderComposer, type QueueVehicle, type SentReminder } from "./reminder-composer";

export const metadata = { title: "Reminders" };

function dueDays(d: string): number {
  return Math.ceil((new Date(d).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
}

const soonestDue = (v: QueueVehicle) => Math.min(v.motDays ?? Infinity, v.svcDays ?? Infinity);

type VehicleRow = {
  id: string;
  registration: string;
  make: string | null;
  model: string | null;
  year: number | null;
  mot_expiry: string | null;
  service_due: string | null;
  customer: { id: string; full_name: string | null; email: string | null; phone: string | null } | null;
  reminders: { sent_at: string }[];
};

export default async function RemindersPage() {
  const ctx = await requireStaffContext();
  const admin = createAdminClient();

  const in60 = new Date();
  in60.setDate(in60.getDate() + 60);

  const cutoff = in60.toISOString().split("T")[0];

  const [rawVehicles, remindersRes] = await Promise.all([
    allRows<VehicleRow>((from, to) =>
      admin
        .from("vehicles")
        .select(
          "id, registration, make, model, year, mot_expiry, service_due, customer:customers!inner(id, full_name, email, phone), reminders(sent_at)",
        )
        .eq("organization_id", ctx.organization.id)
        .or(`mot_expiry.lte.${cutoff},service_due.lte.${cutoff}`)
        // Only the last reminder that reached them.
        .eq("reminders.status", "sent")
        .order("sent_at", { referencedTable: "reminders", ascending: false })
        .limit(1, { referencedTable: "reminders" })
        .order("id")
        .range(from, to),
    ),
    admin
      .from("reminders")
      .select(
        "id, type, channel, subject, status, sent_at, message_text, customer:customers(id, full_name), vehicle:vehicles(id, registration)",
      )
      .eq("organization_id", ctx.organization.id)
      .order("sent_at", { ascending: false })
      .limit(300),
  ]);

  if (remindersRes.error) throw new Error(`reminders: ${remindersRes.error.message}`);

  type ReminderRow = {
    id: string;
    type: string;
    channel: string;
    subject: string;
    status: string;
    sent_at: string;
    message_text: string | null;
    customer: { id: string; full_name: string | null } | null;
    vehicle: { id: string; registration: string } | null;
  };

  const rawReminders = (remindersRes.data ?? []) as unknown as ReminderRow[];

  const bookings = await fetchVehicleBookings(admin, rawVehicles.map((v) => v.id));

  const queue: QueueVehicle[] = rawVehicles
    .filter((v) => v.customer)
    .map((v) => {
      const visits = bookings.get(v.id) ?? [];
      const booked = bookedWork(visits);
      const allBooked = (!v.mot_expiry || !!booked.mot) && (!v.service_due || !!booked.service);
      // What's left to remind them about, or everything when it's all booked.
      const motDays = v.mot_expiry && (allBooked || !booked.mot) ? dueDays(v.mot_expiry) : null;
      const svcDays = v.service_due && (allBooked || !booked.service) ? dueDays(v.service_due) : null;
      let primaryReminderType: "mot" | "service" = "mot";
      if (motDays === null && svcDays !== null) primaryReminderType = "service";
      else if (svcDays !== null && motDays !== null && svcDays < motDays)
        primaryReminderType = "service";
      return {
        vehicleId: v.id,
        customerId: v.customer!.id,
        customerName: v.customer!.full_name,
        customerEmail: v.customer!.email,
        customerPhone: v.customer!.phone,
        registration: v.registration,
        make: v.make,
        model: v.model,
        year: v.year,
        motExpiry: v.mot_expiry,
        serviceDue: v.service_due,
        motDays,
        svcDays,
        primaryReminderType,
        lastReminderAt: v.reminders[0]?.sent_at ?? null,
        bookedAt: visits[0]?.at ?? null,
        allBooked,
      };
    })
    // Longest overdue first. Nobody needs a nudge about work that's already in the diary, so those go last.
    .sort((a, b) => Number(a.allBooked) - Number(b.allBooked) || soonestDue(a) - soonestDue(b));

  // Group reminders into sent history
  const groupMap = new Map<string, SentReminder>();
  for (const r of rawReminders) {
    const hourKey = r.sent_at ? r.sent_at.slice(0, 13) : "unknown";
    const key = `${r.customer?.id ?? "none"}|${r.subject}|${hourKey}`;
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        key,
        subject: r.subject,
        type: r.type,
        sentAt: r.sent_at,
        customerName: r.customer?.full_name ?? null,
        customerId: r.customer?.id ?? null,
        registration: r.vehicle?.registration ?? null,
        email: null,
        sms: null,
        whatsapp: null,
        emailText: null,
        smsText: null,
        whatsappText: null,
      });
    }
    const group = groupMap.get(key)!;
    const result = r.status === "sent" ? ("sent" as const) : ("failed" as const);
    if (r.channel === "email") { group.email = result; group.emailText = r.message_text ?? null; }
    else if (r.channel === "sms") { group.sms = result; group.smsText = r.message_text ?? null; }
    else if (r.channel === "whatsapp") { group.whatsapp = result; group.whatsappText = r.message_text ?? null; }
  }
  const history = [...groupMap.values()].slice(0, 60);

  const { data: orgData } = await admin
    .from("organizations")
    .select("primary_color")
    .eq("id", ctx.organization.id)
    .single();

  const brandColor = (orgData as { primary_color?: string } | null)?.primary_color ?? "#6366f1";

  return <ReminderComposer queue={queue} history={history} brandColor={brandColor} canAutomate={hasPermission(ctx, "automations")} />;
}
