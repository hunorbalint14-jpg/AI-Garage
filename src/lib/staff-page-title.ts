import type { Metadata } from "next";
import { getStaffContext } from "@/lib/staff-context";

type Row = { vehicle?: { registration: string } | null; full_name?: string; invoice_number?: string; name?: string };

const PAGES = {
  job: { table: "jobs", select: "vehicle:vehicles(registration)", label: "Job" },
  booking: { table: "bookings", select: "vehicle:vehicles(registration)", label: "Booking" },
  quote: { table: "quotes", select: "vehicle:vehicles(registration)", label: "Quote" },
  customer: { table: "customers", select: "full_name", label: "Customer" },
  invoice: { table: "invoices", select: "invoice_number", label: "Invoice" },
  fleet: { table: "fleet_companies", select: "name", label: "Fleet company" },
} as const;

/** Tab title for one record, so tabs can be told apart. Reads as the signed-in user, so it names only what they may see. */
export async function recordTitle(kind: keyof typeof PAGES, params: Promise<{ id: string }>): Promise<Metadata> {
  const { table, select, label } = PAGES[kind];
  const ctx = await getStaffContext();
  if (!ctx) return { title: label };
  const { data } = await ctx.supabase.from(table).select(select).eq("id", (await params).id).maybeSingle();
  const row = data as Row | null;
  if (row?.vehicle) return { title: `${row.vehicle.registration} · ${label}` };
  return { title: row?.full_name ?? row?.invoice_number ?? row?.name ?? label };
}
