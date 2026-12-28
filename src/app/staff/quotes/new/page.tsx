import Link from "next/link";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { readLabourChargeRate } from "@/lib/settings-writes";
import { cachedActiveProducts } from "@/lib/location-cache";
import { QuoteBuilder } from "./quote-builder";
import { notFound } from "next/navigation";
import { canDraftQuotes } from "@/lib/staff-access";
import { hasPermission } from "@/lib/permissions";

export const metadata = { title: "New quote" };

export const dynamic = "force-dynamic";

export default async function NewQuotePage() {
  const ctx = await requireStaffContext();
  if (!canDraftQuotes(ctx)) notFound();
  const admin = createAdminClient();

  // Products + org default validity in parallel. Customers/vehicles come from
  // the typeahead picker on demand.
  const [cachedProducts, orgRes, labourRate] = await Promise.all([
    cachedActiveProducts(ctx.location.id),
    admin
      .from("organizations")
      .select("quote_validity_days, vat_registered")
      .eq("id", ctx.organization.id)
      .maybeSingle(),
    readLabourChargeRate(admin, ctx.organization.id),
  ]);

  const products = cachedProducts.map((p) => ({
    id: p.id,
    name: p.name,
    unit_price: p.unit_price,
    category: p.category ?? "",
  }));
  const validityDays = Number((orgRes.data as { quote_validity_days?: number } | null)?.quote_validity_days ?? 30);

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <div>
        <Link href="/staff/quotes" className="text-sm text-muted-foreground underline">← Back to quotes</Link>
      </div>
      <div>
        <h1 className="text-2xl font-bold">New quote</h1>
        <p className="text-sm text-muted-foreground mt-1">Draft a quote for a prospect or existing customer. Default validity: {validityDays} days (configurable in settings).</p>
      </div>

      <QuoteBuilder
        products={products}
        defaultValidityDays={validityDays}
        canSend={hasPermission(ctx, "quotes_send")}
        labourRate={labourRate}
        vatRegistered={orgRes.data?.vat_registered !== false}
      />
    </div>
  );
}
