import { createAdminClient } from "@/lib/supabase/admin";
import { onlinePaymentToRefund } from "@/lib/booking-refund";
import { addressOneLine, garageLabel } from "@/lib/garage-identity";
import { tenantOrigin } from "@/lib/stripe";

type Row = {
  status: string;
  scheduled_at: string;
  paid_amount_pence: number | null;
  visit_postcode: string | null;
  customer: { email: string | null; user_id: string | null } | null;
  service: { name: string } | null;
  location: { name: string; address: string | null; organization: { name: string; slug: string } | null } | null;
};

function Card({ title, tick, children }: { title: string; tick?: boolean; children: React.ReactNode }) {
  return (
    <main className="dark flex min-h-screen items-center justify-center bg-[#0b0d11] px-6 text-white">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-6 text-center text-sm text-gray-300 sm:p-10">
        {tick && (
          <div aria-hidden className="mx-auto mb-6 inline-flex h-14 w-14 items-center justify-center rounded-full bg-green-500/20 text-3xl text-green-300">
            ✓
          </div>
        )}
        <h1 className="mb-3 text-2xl font-bold text-white">{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** Where Stripe sends the customer after paying or saving a card: what is booked, when and at which branch. */
export async function BookingOutcome({ id, note }: { id: string; note?: string }) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("bookings")
    .select("status, scheduled_at, paid_amount_pence, visit_postcode, customer:customers(email, user_id), service:services(name), location:locations(name, address, organization:organizations!organization_id(name, slug))")
    .eq("id", id)
    .maybeSingle();
  const b = data as unknown as Row | null;
  const org = b?.location?.organization;
  if (!b || !org) {
    return (
      <Card title={error ? "We can't show this booking right now" : "We can't find this booking"}>
        <p>Your confirmation email has the details. If you don&apos;t have one, please contact the garage.</p>
      </Card>
    );
  }

  const where = garageLabel({ orgName: org.name, locationName: b.location!.name });
  const when = new Date(b.scheduled_at).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });
  const what = b.service?.name ?? "appointment";

  if (b.status === "cancelled") {
    const refund = await onlinePaymentToRefund(admin, id);
    return (
      <Card title="This booking is cancelled">
        <p>
          Your {what} at {where} on {when} is cancelled.
        </p>
        {refund && <p className="mt-2">You paid {refund.amount} online, so a refund is due. The garage will arrange it.</p>}
        <a href={`${tenantOrigin(org.slug)}/book`} className="mt-4 inline-flex min-h-11 items-center font-semibold text-green-300 underline">
          Book another time
        </a>
      </Card>
    );
  }

  // Stripe can send the customer here a moment before it tells us they paid.
  const paying = b.status === "payment_pending";
  return (
    <Card title={paying ? "We're confirming your payment" : "Booking confirmed"} tick={!paying}>
      <p className="font-semibold text-white">{what}</p>
      <p className="font-semibold text-white">{when}</p>
      {/* Anyone with the booking's id can open this page, so not the full address of a visit. */}
      {b.visit_postcode ? (
        <p className="mt-2">
          {where} will come to the car at {b.visit_postcode}.
        </p>
      ) : (
        <p className="mt-2">
          {where}
          {b.location!.address && <span className="block">{addressOneLine(b.location!.address)}</span>}
        </p>
      )}
      {b.paid_amount_pence ? (
        <p className="mt-2">
          {new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(b.paid_amount_pence / 100)} paid.
        </p>
      ) : null}
      {note && <p className="mt-4">{note}</p>}
      {b.customer?.email && (
        <p className="mt-4">{paying ? "We'll email your booking details when it's done." : "We've emailed your booking details."}</p>
      )}
      <a
        href={`${tenantOrigin(org.slug)}${b.customer?.user_id ? "/dashboard" : "/register"}`}
        className="mt-4 inline-flex min-h-11 items-center font-semibold text-green-300 underline"
      >
        {b.customer?.user_id ? "View my bookings" : "Create an account to manage your booking"}
      </a>
    </Card>
  );
}
