import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { GarageMessage } from "@/components/link-message";
import { PayLink } from "../../pay-link";
import { getPayInvoice } from "../../invoice";

export const metadata: Metadata = {
  title: "Payment cancelled",
  icons: {
    icon: [
      { url: "/brand/icon/aigarage-favicon.svg", type: "image/svg+xml" },
      { url: "/brand/icon/png/favicon-32.png", sizes: "32x32", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
  },
};

const gbp = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

export default async function PayCancelledPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const inv = await getPayInvoice(id);
  if (!inv) return <GarageMessage title="Invoice not found">Check you have the whole link from your invoice email.</GarageMessage>;
  if (inv.status === "paid") redirect(`/pay/${id}/done`);

  return (
    <GarageMessage garage={inv.garage} phone={inv.phone} title="You haven't paid yet">
      <p>
        You left the payment page, so nothing was charged. Invoice{" "}
        <span className="font-mono text-white">{inv.number}</span> still has{" "}
        <span className="font-semibold tabular-nums text-white">{gbp(inv.due)}</span> to pay.
      </p>
      <PayLink id={id}>Try again</PayLink>
    </GarageMessage>
  );
}
