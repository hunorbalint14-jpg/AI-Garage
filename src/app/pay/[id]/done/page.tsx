import type { Metadata } from "next";
import { GarageMessage } from "@/components/link-message";
import { PayLink } from "../../pay-link";
import { getPayInvoice } from "../../invoice";

export const metadata: Metadata = {
  title: "Payment received",
  icons: {
    icon: [
      { url: "/brand/icon/aigarage-favicon.svg", type: "image/svg+xml" },
      { url: "/brand/icon/png/favicon-32.png", sizes: "32x32", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
  },
};

const gbp = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

export default async function PayDonePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ session_id?: string }>;
}) {
  const [{ id }, { session_id }] = await Promise.all([params, searchParams]);
  const inv = await getPayInvoice(id);
  if (!inv) return <GarageMessage title="Invoice not found">Check you have the whole link from your invoice email.</GarageMessage>;

  const paid = inv.status === "paid";
  return (
    <GarageMessage
      garage={inv.garage}
      phone={inv.phone}
      title={paid ? "Payment received" : session_id ? "Thank you" : "This invoice isn't paid yet"}
    >
      <p>
        Invoice <span className="font-mono text-white">{inv.number}</span> for{" "}
        <span className="font-semibold tabular-nums text-white">{gbp(inv.total)}</span>
        {paid && " is paid"}.
      </p>
      {paid ? (
        session_id && <p className="mt-2">Your receipt is on its way by email.</p>
      ) : session_id ? (
        <p className="mt-2">Your payment is being confirmed, which usually takes a minute. You don&apos;t need to pay again.</p>
      ) : (
        <PayLink id={id}>Pay now</PayLink>
      )}
    </GarageMessage>
  );
}
