import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { createAdminClient } from "@/lib/supabase/admin";
import { ReviseForm } from "./revise-form";
import { canDraftQuotes } from "@/lib/staff-access";
import { hasPermission } from "@/lib/permissions";
import { invoicedVatRate } from "@/lib/vat";

export const metadata = { title: "Edit quote" };

export const dynamic = "force-dynamic";

type PersonRef = { full_name: string | null; email: string | null; phone: string | null } | null;

type QuoteRow = {
  id: string;
  quote_type: "job" | "standalone";
  location_id: string;
  status: string;
  title: string | null;
  description: string | null;
  customer_message: string | null;
  revision_number: number;
  customer: PersonRef;
  job: { customer: PersonRef } | null;
};

export default async function ReviseQuotePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const ctx = await requireStaffContext();
  if (!canDraftQuotes(ctx)) notFound();
  const admin = createAdminClient();

  const { data } = await admin
    .from("quotes")
    .select(
      "id, quote_type, location_id, status, title, description, customer_message, revision_number, customer:customers(full_name, email, phone), job:jobs(customer:customers(full_name, email, phone))",
    )
    .eq("id", id)
    .maybeSingle();
  const quote = data as unknown as QuoteRow | null;
  if (!quote || quote.location_id !== ctx.location.id) notFound();
  const isDraft = quote.status === "draft";
  if (!isDraft && !hasPermission(ctx, "quotes_send")) notFound();
  if (!isDraft && quote.status !== "pending" && quote.status !== "expired") {
    redirect(`/staff/quotes/${id}`);
  }

  const { data: itemRows, error: itemsErr } = await admin
    .from("quote_items")
    .select("description, type, quantity, unit_price, product_id, no_vat, labour_source, inspection_item_id")
    .eq("quote_id", id)
    .order("sort_order");
  // Shown as an empty quote, a save would make it one.
  if (itemsErr) throw new Error(itemsErr.message);
  const items = (itemRows ?? []) as {
    description: string;
    type: "part" | "labour" | "other";
    quantity: number;
    unit_price: number;
    product_id: string | null;
    no_vat: boolean;
    labour_source: "garage" | "ai" | null;
    inspection_item_id: string | null;
  }[];

  const vatRate = await invoicedVatRate(admin, ctx.organization.id, "standard");
  const customer = quote.quote_type === "job" ? quote.job?.customer ?? null : quote.customer;

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <div className="text-sm">
        <Link href={`/staff/quotes/${id}`} className="text-muted-foreground underline">
          ← Back to quote
        </Link>
      </div>
      <div>
        <h1 className="text-2xl font-bold">{isDraft ? "Edit draft quote" : "Revise and send again"}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {isDraft
            ? "The customer sees nothing until you send it."
            : `This makes version ${quote.revision_number + 1}. The customer's current link stops working, and they get a new one with your note about what changed.`}
        </p>
      </div>
      <ReviseForm
        quoteId={quote.id}
        isDraft={isDraft}
        initialTitle={quote.title ?? ""}
        initialDescription={quote.description ?? ""}
        initialCustomerMessage={quote.customer_message ?? ""}
        initialItems={items}
        customerName={customer?.full_name ?? null}
        hasEmail={!!customer?.email}
        hasPhone={!!customer?.phone}
        vatRate={vatRate}
      />
    </div>
  );
}
