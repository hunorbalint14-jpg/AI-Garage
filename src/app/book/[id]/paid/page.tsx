import type { Metadata } from "next";
import { BookingOutcome } from "../booking-outcome";

export const metadata: Metadata = {
  title: "Booking confirmed",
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

export default async function BookingPaidPage({ params }: { params: Promise<{ id: string }> }) {
  return <BookingOutcome id={(await params).id} />;
}
