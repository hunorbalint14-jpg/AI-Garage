import type { Metadata } from "next";
import { createAdminClient } from "@/lib/supabase/admin";
import { tenantOrigin } from "@/lib/stripe";
import { inspectionToPay } from "@/lib/booking-pay";

export const metadata: Metadata = {
  title: "Booking payment cancelled",
  icons: {
    icon: [
      { url: "/brand/icon/aigarage-favicon.svg", type: "image/svg+xml" },
      { url: "/brand/icon/png/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/icon/png/favicon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [
      { url: "/brand/icon/png/apple-touch-icon.png", sizes: "180x180" },
    ],
    shortcut: "/favicon.ico",
  },
};

export default async function BookingCancelledPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const admin = createAdminClient();
  const { data: booking } = await admin
    .from("bookings")
    .select("id, status, location:locations(slug, organization:organizations!organization_id(slug))")
    .eq("id", id)
    .maybeSingle();

  type BookingRow = {
    id: string;
    status: string;
    location: { slug: string; organization: { slug: string } | null } | null;
  };
  const b = booking as unknown as BookingRow | null;
  const orgSlug = b?.location?.organization?.slug ?? null;
  const bookUrl = orgSlug ? `${tenantOrigin(orgSlug)}/book` : "/book";
  // The booking is still held awaiting payment — offer the way back into
  // Stripe (/book/[id]/pay reuses or regenerates the checkout session).
  const pending = b?.status === "payment_pending" && orgSlug;
  // Or it was already confirmed without paying, so it stands either way.
  const confirmed = !pending && !!(await inspectionToPay(admin, id));
  const canRetry = pending || confirmed;
  // Nothing left to pay online: it was paid already, or the garage takes payment itself.
  const stands = b?.status === "scheduled" && !confirmed;

  return (
    <main className="dark min-h-screen flex items-center justify-center bg-[#0b0d11] text-white px-6">
      <div className="max-w-md w-full text-center rounded-2xl border border-white/10 bg-white/5 backdrop-blur-sm p-10">
        <h1 className="text-2xl font-bold">{stands ? "Your booking is confirmed" : "Payment cancelled"}</h1>
        <p className="mt-3 text-sm text-gray-300">
          {confirmed
            ? "No charge was made. Your appointment still stands. Please pay online before it if you can."
            : canRetry
              ? "No charge was made. We hold your time for 30 minutes after you book. Pay to confirm it, or choose a new time."
              : stands
                ? "Your appointment is confirmed, so there is nothing more to do."
                : "No charge was made and the booking slot was not held. Choose a new time to book your appointment."}
        </p>
        <div className="mt-6 flex flex-col items-center gap-3">
          {canRetry && (
            <a
              href={`${tenantOrigin(orgSlug!)}/book/${b!.id}/pay`}
              className="inline-block rounded-lg bg-green-500 px-5 py-2.5 text-sm font-semibold text-black hover:bg-green-400 transition-colors"
            >
              Complete payment →
            </a>
          )}
          <a
            href={bookUrl}
            className={
              canRetry
                ? "inline-flex min-h-11 items-center text-sm text-gray-300 underline hover:text-white"
                : "inline-block rounded-lg bg-green-500 px-5 py-2.5 text-sm font-semibold text-black hover:bg-green-400 transition-colors"
            }
          >
            {canRetry ? "Choose a new time" : stands ? "Make another booking" : "Back to booking"}
          </a>
        </div>
      </div>
    </main>
  );
}
