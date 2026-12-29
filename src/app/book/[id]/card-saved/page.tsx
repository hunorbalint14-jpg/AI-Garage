import type { Metadata } from "next";
import { BookingOutcome } from "../booking-outcome";

export const metadata: Metadata = {
  title: "Booking confirmed",
};

// Landing page after the no-show card-save step (both success and skip —
// the booking is confirmed either way; the card is just the safety net).
export default async function CardSavedPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ skipped?: string }>;
}) {
  return (
    <BookingOutcome
      id={(await params).id}
      note={
        (await searchParams).skipped
          ? "No card was saved. That's fine, your appointment still stands."
          : "Stripe has saved your card. You're only charged if you miss the appointment without telling the garage."
      }
    />
  );
}
