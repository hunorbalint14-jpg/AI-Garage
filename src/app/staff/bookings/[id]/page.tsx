import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { onlinePaymentToRefund } from "@/lib/booking-refund";
import { listLocationStaff } from "@/lib/staff-directory";
import { cachedActiveServices, cachedBays } from "@/lib/location-cache";
import { whyServiceIsFixed } from "@/lib/booking-edit";
import { TechnicianSelector } from "@/components/staff/technician-selector";
import { PhoneLink } from "@/components/phone-link";
import { assignBookingTechnician } from "../actions";
import { BookingActions } from "./booking-actions";
import { BaySelector } from "./bay-selector";
import { STATUS_TONE } from "../booking-display";
import { WorkshopBadge } from "@/components/staff/workshop";
import { VISIT_COLUMNS, VisitDetails, type VisitInfo } from "@/components/staff/visit-details";
import { VisitFeeForm } from "./visit-fee-form";
import { CopyPayLink } from "./copy-pay-link";
import { inspectionToPay } from "@/lib/booking-pay";
import { poundsText } from "@/lib/visits";
import { ukDateTime } from "@/lib/business-hours";
import { recordTitle } from "@/lib/staff-page-title";

export const generateMetadata = ({ params }: { params: Promise<{ id: string }> }) => recordTitle("booking", params);

type Booking = VisitInfo & {
  id: string;
  scheduled_at: string;
  duration_minutes: number;
  type: string;
  status: string;
  notes: string | null;
  created_at: string;
  bay_id: string | null;
  assigned_to: string | null;
  customer: { id: string; full_name: string | null; email: string | null; phone: string | null } | null;
  vehicle: { id: string; registration: string; make: string | null; model: string | null; year: number | null; customer_id: string | null } | null;
  service: { pre_purchase: boolean } | null;
  buyer_agreed_at: string | null;
  paid_at: string | null;
  paid_amount_pence: number | null;
  location_id: string;
  card_on_file_at: string | null;
  covered_by_plan: boolean;
  service_id: string | null;
  from_quote_id: string | null;
  no_show_charged_at: string | null;
  no_show_charge_amount_pence: number | null;
  no_show_charge_error: string | null;
};

type LinkedJob = { id: string; status: string; completed_at: string | null };

function statusLabel(s: string) {
  if (s === "in_progress") return "In progress";
  if (s === "no_show") return "No show";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function typeLabel(t: string) {
  if (t === "mot") return "MOT";
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export default async function BookingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const ctx = await requireStaffContext();
  const admin = createAdminClient();

  const [bookingRes, jobRes, bays, staff] = await Promise.all([
    admin
      .from("bookings")
      .select(
        `id, scheduled_at, duration_minutes, type, status, notes, created_at, location_id, bay_id, assigned_to, service_id, from_quote_id, card_on_file_at, covered_by_plan, no_show_charged_at, no_show_charge_amount_pence, no_show_charge_error, customer:customers(id, full_name, email, phone), vehicle:vehicles(id, registration, make, model, year, customer_id), service:services(pre_purchase), buyer_agreed_at, paid_at, paid_amount_pence, ${VISIT_COLUMNS}`,
      )
      .eq("id", id)
      .maybeSingle(),
    admin
      .from("jobs")
      .select("id, status, completed_at")
      .eq("booking_id", id)
      .maybeSingle(),
    cachedBays(ctx.location.id),
    listLocationStaff(ctx.location.id, ctx.organization.id),
  ]);

  const { data: orgFeeRow } = await admin
    .from("organizations")
    .select("no_show_fee_pence")
    .eq("id", ctx.organization.id)
    .maybeSingle();
  const noShowFeePence = Number((orgFeeRow as { no_show_fee_pence?: number } | null)?.no_show_fee_pence ?? 0);

  const booking = bookingRes.data as unknown as Booking | null;
  if (!booking || booking.location_id !== ctx.location.id) notFound();

  const job = jobRes.data as LinkedJob | null;
  const refund = booking.status === "cancelled" ? await onlinePaymentToRefund(admin, booking.id) : null;
  const toPay = booking.service?.pre_purchase ? await inspectionToPay(admin, booking.id) : null;

  const editable = booking.status === "scheduled";
  const [services, { data: cars }] = editable
    ? await Promise.all([
        cachedActiveServices(ctx.location.id),
        admin
          .from("vehicles")
          .select("id, registration, make, model")
          .eq("organization_id", ctx.organization.id)
          .eq("customer_id", booking.customer?.id ?? "")
          .order("created_at"),
      ])
    : [[], { data: null }];

  const hasContact = !!(booking.customer?.email || booking.customer?.phone);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/staff/bookings" className="text-sm text-muted-foreground underline">
          ← Back to bookings
        </Link>
      </div>

      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">
            {typeLabel(booking.type)} appointment
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {new Date(booking.scheduled_at).toLocaleString("en-GB", {
              timeZone: "Europe/London",
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
            {" — "}
            {booking.duration_minutes} min
          </p>
        </div>
        <WorkshopBadge tone={STATUS_TONE[booking.status] ?? "neutral"} className="mt-1 shrink-0">
          {statusLabel(booking.status)}
        </WorkshopBadge>
      </div>

      {refund && (
        <p role="status" className="rounded-lg border border-ws-amber-border p-4 text-sm">
          <strong>Refund due.</strong> The customer paid {refund.amount} online for this cancelled booking.{" "}
          {refund.invoiceId && (
            <Link href={`/staff/invoices/${refund.invoiceId}`} className="underline">
              Refund it from the invoice
            </Link>
          )}
        </p>
      )}

      <section className="rounded-lg border p-4">
        <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3 mb-3">
          Customer & Vehicle
        </h2>
        <dl className="grid grid-cols-[140px_1fr] gap-y-1 text-sm">
          <dt className="text-muted-foreground">Customer</dt>
          <dd>
            {booking.customer ? (
              <Link href={`/staff/customers/${booking.customer.id}`} className="underline">
                {booking.customer.full_name ?? "Unknown"}
              </Link>
            ) : "—"}
          </dd>
          {booking.customer?.email && (
            <>
              <dt className="text-muted-foreground">Email</dt>
              <dd>{booking.customer.email}</dd>
            </>
          )}
          {booking.customer?.phone && (
            <>
              <dt className="text-muted-foreground">Phone</dt>
              <dd>
                <PhoneLink phone={booking.customer.phone} />
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">Vehicle</dt>
          <dd>
            {booking.vehicle ? (
              <span>
                <span className="font-mono">{booking.vehicle.registration}</span>
                {booking.vehicle.make || booking.vehicle.model ? (
                  <span className="text-muted-foreground">
                    {" — "}{[booking.vehicle.year, booking.vehicle.make, booking.vehicle.model].filter(Boolean).join(" ")}
                  </span>
                ) : null}
              </span>
            ) : "—"}
          </dd>
        </dl>
        {booking.service?.pre_purchase && (
          <p className="mt-3 text-sm">
            They want to buy this car, so it isn&apos;t in their vehicles.
            {booking.buyer_agreed_at &&
              ` On ${new Date(booking.buyer_agreed_at).toLocaleDateString("en-GB")} they confirmed the seller has agreed, and asked for the inspection to go ahead on the day booked.`}
            {booking.vehicle?.customer_id && booking.vehicle.customer_id !== booking.customer?.id && (
              <strong className="mt-1 block font-semibold">
                It&apos;s on file for another of your customers, who may be the seller. Don&apos;t tell the buyer whose it is or what work it has had.
              </strong>
            )}
          </p>
        )}
      </section>

      <VisitDetails visit={booking}>
        {booking.visit_fee === null && booking.status === "scheduled" && <VisitFeeForm bookingId={booking.id} />}
      </VisitDetails>

      {(booking.paid_at || booking.covered_by_plan || toPay) && (
        <section className="rounded-lg border p-4">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3 mb-2">Payment</h2>
          {booking.paid_at ? (
            <p className="text-sm">
              <strong>{poundsText((booking.paid_amount_pence ?? 0) / 100)} paid online</strong> on{" "}
              {new Date(booking.paid_at).toLocaleDateString("en-GB")}.
            </p>
          ) : booking.covered_by_plan ? (
            <p className="text-sm">
              <strong>Covered by their plan.</strong> There&apos;s nothing to charge for the service they booked.
            </p>
          ) : (
            toPay && (
              <>
                <p className="text-sm">
                  <strong>{poundsText(toPay.pence / 100)} not paid yet.</strong> The buyer can pay online with this link. It&apos;s also in
                  their confirmation, if you sent one.
                </p>
                <CopyPayLink url={toPay.url} />
              </>
            )
          )}
        </section>
      )}

      {booking.notes && (
        <section className="rounded-lg border p-4">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3 mb-2">Notes</h2>
          <p className="text-sm whitespace-pre-wrap">{booking.notes}</p>
        </section>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        {!booking.visit_postcode && (
          <section className="rounded-lg border p-4">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3 mb-3">
              Bay assignment
            </h2>
            <BaySelector bookingId={booking.id} bays={bays} currentBayId={booking.bay_id} />
          </section>
        )}

        <section className="rounded-lg border p-4">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3 mb-3">
            Technician
          </h2>
          <TechnicianSelector
            entityId={booking.id}
            staff={staff}
            currentUserId={booking.assigned_to}
            assignAction={assignBookingTechnician}
          />
        </section>
      </div>

      {job && (
        <section className="rounded-lg border p-4 bg-muted/20">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ws-text-3 mb-2">Linked Job</h2>
          <p className="text-sm">
            Job <span className="capitalize">{job.status}</span>
            {job.completed_at && ` — completed ${new Date(job.completed_at).toLocaleDateString("en-GB")}`}
            {" — "}
            <Link href={`/staff/jobs/${job.id}`} className="underline">Open job card →</Link>
          </p>
        </section>
      )}

      <BookingActions
        bookingId={booking.id}
        status={booking.status}
        hasJob={!!job}
        scheduledAt={ukDateTime(new Date(booking.scheduled_at))}
        hasContact={hasContact}
        canTellCustomer={hasContact && new Date(booking.scheduled_at) > new Date()}
        visit={
          booking.visit_postcode
            ? {
                feePence: Math.round(Number(booking.visit_fee ?? 0) * 100),
                paidPence: booking.paid_at ? (booking.paid_amount_pence ?? 0) : null,
              }
            : null
        }
        jobId={job?.id}
        cardOnFile={!!booking.card_on_file_at}
        noShowFeePence={noShowFeePence}
        noShowChargedAt={booking.no_show_charged_at}
        noShowChargeAmountPence={booking.no_show_charge_amount_pence}
        noShowChargeError={booking.no_show_charge_error}
        details={
          editable
            ? {
                type: typeLabel(booking.type),
                serviceId: booking.service_id,
                durationMinutes: booking.duration_minutes,
                vehicleId: booking.vehicle?.id ?? null,
                notes: booking.notes,
                services: services.filter((s) => !s.pre_purchase).map((s) => ({ id: s.id, name: s.name, minutes: s.duration_minutes })),
                vehicles: booking.service?.pre_purchase
                  ? null
                  : (cars ?? []).map((v) => ({ id: v.id, label: [v.registration, v.make, v.model].filter(Boolean).join(" ") })),
                serviceFixed: whyServiceIsFixed(booking),
              }
            : null
        }
      />
    </div>
  );
}
