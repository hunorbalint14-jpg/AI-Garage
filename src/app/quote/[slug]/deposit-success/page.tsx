import { Check } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyQuoteAccess } from "@/lib/quote-links";
import { LinkMessage } from "@/components/link-message";
import { PhoneLink } from "@/components/phone-link";

export const metadata = { title: "Deposit paid" };

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function DepositSuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { slug } = await params;
  const { t: token } = await searchParams;

  // Status here is "approved" because the customer already clicked Approve.
  // Stripe webhook handles the actual deposit_paid_at + items application.
  const verify = await verifyQuoteAccess(slug, token ?? null, ["approved"]);
  if (!verify.ok) {
    return (
      <LinkMessage title="Link expired">
        If you paid, the garage has been told. If you&apos;re not sure, contact them.
      </LinkMessage>
    );
  }

  // Read deposit state from the appropriate source table.
  const admin = createAdminClient();
  const table = "quotes";
  const { data } = await admin
    .from(table)
    .select("deposit_paid_at, deposit_amount, location:locations(name, organization:organizations!organization_id(name, phone))")
    .eq("id", verify.quote.id)
    .maybeSingle();
  type Row = {
    deposit_paid_at: string | null;
    deposit_amount: number | null;
    location: { name: string; organization: { name: string; phone: string | null } | null } | null;
  };
  const row = data as Row | null;
  const garageName = row?.location?.organization?.name ?? row?.location?.name ?? "the garage";
  const formatGBP = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

  return (
    <main className="dark min-h-screen w-full grid place-items-center bg-[#0b0d11] px-4 text-white">
      <div className="max-w-md w-full rounded-lg border border-white/10 bg-white/[0.03] p-8 text-center">
        <Check className="h-12 w-12 mx-auto text-green-400 mb-2" />
        <h1 className="text-2xl font-bold mb-2">Deposit received</h1>
        <p className="text-sm text-gray-300 mb-4">
          {row?.deposit_paid_at
            ? `Your ${row.deposit_amount ? formatGBP(row.deposit_amount) + " " : ""}deposit has been received and ${garageName} is continuing the work.`
            : `Your payment is processing. ${garageName} will be told once Stripe confirms it, usually within a minute.`}
        </p>
        {row?.location?.organization?.phone && (
          <p className="text-xs text-gray-400">Any questions? <PhoneLink phone={row.location.organization.phone} /></p>
        )}
      </div>
    </main>
  );
}
