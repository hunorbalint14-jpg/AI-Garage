import type { Metadata } from "next";
import { BookingOutcome } from "../booking-outcome";

export const metadata: Metadata = {
  title: "Booking confirmed",
};

export default async function BookingPaidPage({ params }: { params: Promise<{ id: string }> }) {
  return <BookingOutcome id={(await params).id} />;
}
