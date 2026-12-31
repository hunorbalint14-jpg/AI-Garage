import { cache } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import { outstandingOf } from "@/lib/allocation";
import { garageLabel } from "@/lib/garage-identity";

/** What the pages around a card payment may show. Anyone with the link sees it, so no customer details. */
export const getPayInvoice = cache(async (id: string) => {
  const { data } = await createAdminClient()
    .from("invoices")
    .select("invoice_number, status, total, amount_paid, location:locations(name, organization:organizations!organization_id(name, phone, primary_color))")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const inv = data as unknown as {
    invoice_number: string;
    status: string;
    total: number;
    amount_paid: number | null;
    location: { name: string; organization: { name: string; phone: string | null; primary_color: string | null } | null } | null;
  };
  const org = inv.location?.organization;
  return {
    number: inv.invoice_number,
    status: inv.status,
    total: Number(inv.total),
    due: outstandingOf(inv),
    garage: garageLabel({ orgName: org?.name ?? "", locationName: inv.location?.name }),
    phone: org?.phone ?? null,
    org: org ?? null,
  };
});

