"use client";

import { useState } from "react";
import Link from "next/link";

export type AdminOrgRow = {
  id: string;
  name: string;
  slug: string;
  plan: string;
  billing: "active" | "trialing" | "lapsed" | "free";
  locations: number;
  staff: number;
  customers: number;
  invoices: number;
  revenuePence: number;
  mrrPence: number;
  aiCostPence30d: number;
  stripe: boolean;
  accountingProvider: string | null;
  lastActivity: string | null;
};

type SortKey =
  | "name" | "plan" | "billing" | "locations" | "staff" | "customers"
  | "invoices" | "revenuePence" | "mrrPence" | "aiCostPence30d" | "lastActivity";

const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 2 });
function money(pence: number): string {
  return gbp.format(pence / 100);
}

const BILLING_LABEL: Record<AdminOrgRow["billing"], string> = {
  active: "Active",
  trialing: "Trial",
  lapsed: "Lapsed",
  free: "Free",
};

const ACCOUNTING_LABEL: Record<string, string> = { quickbooks: "QuickBooks", sage: "Sage", xero: "Xero" };

const BILLING_STYLE: Record<AdminOrgRow["billing"], string> = {
  active: "bg-[#13301f] text-[#5fdd9d] border-[#2a5a3a]",
  trialing: "bg-[#1c2740] text-[#7aa2ff] border-[#2c3c63]",
  lapsed: "bg-[#3a1a1a] text-[#ff7b7b] border-[#5a2424]",
  free: "bg-[#23272f] text-[#9aa1ad] border-[#2a2f37]",
};

// Module-level so it isn't re-created each render.
function SortHeader({
  k, label, right, sortKey, dir, onToggle,
}: {
  k: SortKey;
  label: string;
  right?: boolean;
  sortKey: SortKey;
  dir: "asc" | "desc";
  onToggle: (k: SortKey) => void;
}) {
  return (
    <th aria-sort={sortKey === k ? (dir === "asc" ? "ascending" : "descending") : undefined} className={`whitespace-nowrap px-3 font-medium ${right ? "text-right" : "text-left"}`}>
      <button
        type="button"
        onClick={() => onToggle(k)}
        className={`inline-flex items-center gap-1 py-2 hover:text-white ${sortKey === k ? "text-white" : ""}`}
      >
        {label}
        {sortKey === k && <span aria-hidden className="text-[#8b93a1]">{dir === "asc" ? "▲" : "▼"}</span>}
      </button>
    </th>
  );
}

export function OrgTable({ rows }: { rows: AdminOrgRow[] }) {
  const [sortKey, setSortKey] = useState<SortKey>("mrrPence");
  const [dir, setDir] = useState<"asc" | "desc">("desc");

  function toggle(key: SortKey) {
    if (key === sortKey) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setDir(key === "name" ? "asc" : "desc");
    }
  }

  const sorted = [...rows].sort((a, b) => {
    const av = a[sortKey];
    const bv = b[sortKey];
    let cmp: number;
    if (typeof av === "number" && typeof bv === "number") cmp = av - bv;
    else cmp = String(av ?? "").localeCompare(String(bv ?? ""));
    return dir === "asc" ? cmp : -cmp;
  });

  const headerProps = { sortKey, dir, onToggle: toggle };

  return (
    <div className="overflow-x-auto @container/list rounded-xl border border-[#23272f]">
      <table className="phone-cards w-full border-collapse text-sm">
        <thead className="bg-[#15181d] text-xs text-[#9aa1ad]">
          <tr>
            <SortHeader k="name" label="Garage" {...headerProps} />
            <SortHeader k="plan" label="Plan" {...headerProps} />
            <SortHeader k="billing" label="Billing" {...headerProps} />
            <SortHeader k="locations" label="Branches" right {...headerProps} />
            <SortHeader k="staff" label="Staff" right {...headerProps} />
            <SortHeader k="customers" label="Customers" right {...headerProps} />
            <SortHeader k="invoices" label="Invoices" right {...headerProps} />
            <SortHeader k="revenuePence" label="Taken" right {...headerProps} />
            <SortHeader k="mrrPence" label="Monthly" right {...headerProps} />
            <SortHeader k="aiCostPence30d" label="AI, 30 days" right {...headerProps} />
            <th className="px-3 py-2 text-left font-medium">Connected</th>
            <SortHeader k="lastActivity" label="Last activity" right {...headerProps} />
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.id} className="border-t border-[#23272f] hover:bg-white/[0.02]">
              <td className="px-3 py-2">
                <Link href={`/admin/orgs/${r.id}`} className="font-medium text-white hover:underline">
                  {r.name}
                </Link>
                <div className="font-mono text-[11px] text-[#8b93a1]">{r.slug}</div>
              </td>
              <td className="px-3 py-2 text-[#c7ccd4]">{r.plan}</td>
              <td className="px-3 py-2 narrow:order-1">
                <span className={`whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] ${BILLING_STYLE[r.billing]}`}>
                  {BILLING_LABEL[r.billing]}
                </span>
              </td>
              <td data-label="Branches" className="px-3 py-2 text-right tabular-nums">{r.locations}</td>
              <td data-label="Staff" className="px-3 py-2 text-right tabular-nums">{r.staff}</td>
              <td data-label="Customers" className="px-3 py-2 text-right tabular-nums">{r.customers}</td>
              <td data-label="Invoices" className="px-3 py-2 text-right tabular-nums">{r.invoices}</td>
              <td data-label="Taken" className="px-3 py-2 text-right tabular-nums">{money(r.revenuePence)}</td>
              <td data-label="Monthly" className="px-3 py-2 text-right tabular-nums">{money(r.mrrPence)}</td>
              <td data-label="AI, 30 days" className="px-3 py-2 text-right tabular-nums">{money(r.aiCostPence30d)}</td>
              <td className="px-3 py-2 text-xs text-[#c7ccd4]">
                {[r.stripe && "Stripe", r.accountingProvider && (ACCOUNTING_LABEL[r.accountingProvider] ?? r.accountingProvider)]
                  .filter(Boolean)
                  .join(", ")}
              </td>
              <td data-label="Last activity" className="whitespace-nowrap px-3 py-2 text-right text-xs text-[#9aa1ad]">
                {r.lastActivity ? new Date(r.lastActivity).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"}
              </td>
            </tr>
          ))}
          {sorted.length === 0 && (
            <tr>
              <td colSpan={12} className="px-3 py-8 text-center text-sm text-[#8b93a1]">
                No garages yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
