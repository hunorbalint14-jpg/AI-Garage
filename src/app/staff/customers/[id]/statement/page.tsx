import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildStatement } from "@/lib/statement";
import { garageLocationInline } from "@/lib/garage-identity";
import { loadStatementData } from "../payment-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmailStatementButton } from "./email-button";
import { PrintButton } from "@/app/staff/authorisations/[id]/print-button";

export const metadata = { title: "Statement" };

// Account statement (#504 PR 4): opening balance, period activity with a
// running balance, closing balance, aging on outstanding. Print CSS is the
// PDF (the established stance).

const DAY = 86_400_000;
const fmt = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
const fmtD = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default async function StatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const { id } = await params;
  const { from, to } = await searchParams;
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "invoices")) notFound();
  const admin = createAdminClient();

  const { data: custRow } = await admin
    .from("customers")
    .select("id, organization_id, full_name, email")
    .eq("id", id)
    .maybeSingle();
  const cust = custRow as { id: string; organization_id: string; full_name: string | null; email: string | null } | null;
  if (!cust || cust.organization_id !== ctx.organization.id) notFound();

  // Whole days, both ends included. This month so far unless other dates are chosen.
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const now = new Date();
  const monthStart = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
  const lastMonth = { from: day(monthStart(1)), to: day(new Date(monthStart(0).getTime() - DAY)) };
  const chosen = (d: string | undefined, fallback: string) =>
    d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) ? d : fallback;
  const fromDay = chosen(from, day(monthStart(0)));
  const toDay = chosen(to, day(now));
  const wrongOrder = fromDay > toDay;
  const fromIso = new Date(fromDay).toISOString();
  const toIso = new Date(Date.parse(toDay) + DAY).toISOString();
  const period = `${fmtD(fromDay)} to ${fmtD(toDay)}`;

  const [data, { data: locRow }] = await Promise.all([
    loadStatementData(admin, id),
    admin.from("locations").select("address").eq("id", ctx.location.id).maybeSingle(),
  ]);
  const s = buildStatement({ ...data, fromIso, toIso });

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-5 print:max-w-none">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <Link href={`/staff/customers/${id}`} className="text-sm text-muted-foreground underline underline-offset-2">
          ← Back to the customer
        </Link>
        <PrintButton />
      </div>

      <div className="flex flex-col gap-3 rounded-lg border p-4 print:hidden">
        <form className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            From
            <Input type="date" name="from" defaultValue={fromDay} key={fromDay} required className="text-foreground" />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            To
            <Input type="date" name="to" defaultValue={toDay} key={toDay} required className="text-foreground" />
          </label>
          <Button type="submit" variant="outline">Show</Button>
          <Link
            href={`/staff/customers/${id}/statement?from=${lastMonth.from}&to=${lastMonth.to}`}
            className="py-2 text-sm underline underline-offset-2"
          >
            Last month
          </Link>
        </form>
        {wrongOrder ? (
          <p role="alert" className="text-sm text-ws-red">The first date is after the last one. Change one of them.</p>
        ) : cust.email ? (
          <div className="flex flex-wrap items-center gap-3">
            <EmailStatementButton key={period} customerId={id} email={cust.email} period={period} fromIso={fromIso} toIso={toIso} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            To email this, <Link href={`/staff/customers/${id}`} className="underline">add an email address</Link> for the customer first.
          </p>
        )}
      </div>

      <div>
        <h1 className="text-2xl font-bold">Statement of account</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {cust.full_name ?? "Customer"} · {period}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {garageLocationInline({ orgName: ctx.organization.name, locationName: ctx.location.name, address: locRow?.address })}
        </p>
      </div>

      <div className="overflow-x-auto rounded-lg border print:border-black/30">
        <table className="phone-cards w-full min-w-[560px] text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">Date</th>
              <th className="px-3 py-2 font-medium">Detail</th>
              <th className="px-3 py-2 font-medium text-right">Invoiced</th>
              <th className="px-3 py-2 font-medium text-right">Paid</th>
              <th className="px-3 py-2 font-medium text-right">Balance</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-t bg-muted/20">
              <td className="px-3 py-2" colSpan={4}>Opening balance</td>
              <td className="px-3 py-2 text-right tabular-nums font-medium max-sm:order-1">{fmt(s.opening)}</td>
            </tr>
            {s.lines.map((l, i) => (
              <tr key={i} className="border-t">
                <td className="px-3 py-2 whitespace-nowrap">{fmtD(l.date)}</td>
                <td className="px-3 py-2 capitalize">
                  {l.kind === "invoice" ? `Invoice ${l.reference}` : `Payment · ${l.reference}`}
                </td>
                <td data-label={l.debit !== null ? "Invoiced" : undefined} className="px-3 py-2 text-right tabular-nums">{l.debit !== null ? fmt(l.debit) : ""}</td>
                <td data-label={l.credit !== null ? "Paid" : undefined} className="px-3 py-2 text-right tabular-nums text-ws-green">{l.credit !== null ? fmt(l.credit) : ""}</td>
                <td data-label="Balance" className="px-3 py-2 text-right tabular-nums max-sm:order-1">{fmt(l.balance)}</td>
              </tr>
            ))}
            {s.lines.length === 0 && (
              <tr className="border-t">
                <td className="px-3 py-3 text-muted-foreground" colSpan={5}>No activity in this period.</td>
              </tr>
            )}
            <tr className="border-t-2 bg-muted/20 font-semibold">
              <td className="px-3 py-2" colSpan={4}>Closing balance</td>
              <td className="px-3 py-2 text-right tabular-nums max-sm:order-1">{fmt(s.closing)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <section className="rounded-lg border p-4 print:border-black/30">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3">
          Still to be paid, by how late it is
        </h2>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
          <div><p className="text-muted-foreground text-xs">Not yet due</p><p className="tabular-nums font-medium">{fmt(s.aging.current)}</p></div>
          <div><p className="text-muted-foreground text-xs">1 to 30 days late</p><p className="tabular-nums font-medium">{fmt(s.aging.d30)}</p></div>
          <div><p className="text-muted-foreground text-xs">31 to 60 days late</p><p className={`tabular-nums font-medium ${s.aging.d60 > 0 ? "text-ws-amber" : ""}`}>{fmt(s.aging.d60)}</p></div>
          <div><p className="text-muted-foreground text-xs">More than 60 days</p><p className={`tabular-nums font-medium ${s.aging.d90 > 0 ? "text-ws-red" : ""}`}>{fmt(s.aging.d90)}</p></div>
          <div><p className="text-muted-foreground text-xs">Total</p><p className="tabular-nums font-semibold">{fmt(s.totalOutstanding)}</p></div>
        </div>
      </section>

      <p className="text-xs text-muted-foreground">
        These amounts are what is left to pay on each invoice. Payments go to the oldest invoice first.
      </p>
    </div>
  );
}
