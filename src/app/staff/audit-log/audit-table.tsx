"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight } from "lucide-react";
import { auditLabel } from "@/lib/audit-labels";

export type AuditRow = {
  id: string;
  organization_id: string | null;
  actor_user_id: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  metadata: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
};

const ITEM: Record<string, { name: string; path?: string }> = {
  job: { name: "Job", path: "jobs" },
  job_quote: { name: "Quote", path: "quotes" },
  standalone_quote: { name: "Quote", path: "quotes" },
  customer: { name: "Customer", path: "customers" },
  invoice: { name: "Invoice", path: "invoices" },
  booking: { name: "Booking", path: "bookings" },
  work_authorisation: { name: "Customer agreement", path: "authorisations" },
  support_ticket: { name: "Support request", path: "support" },
  auth_user: { name: "Staff account" },
  location_user: { name: "Staff member" },
  webauthn_credential: { name: "Passkey" },
  location: { name: "Branch" },
  organization: { name: "Garage" },
  doc_share: { name: "Document link" },
  tyre_recommendation: { name: "Tyre advice" },
};

const words = (code: string) => code.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** What a row is about: its name, and its page where it has one. A deleted item has none left to open. */
function itemOf(r: AuditRow): { name: string; href: string | null } | null {
  if (!r.entity_type) return null;
  const { name, path } = ITEM[r.entity_type] ?? { name: words(r.entity_type) };
  const jobId = r.metadata?.job_id;
  if (/\.(delete|hard_delete)$/.test(r.action)) return { name, href: null };
  if (path && r.entity_id) return { name, href: `/staff/${path}/${r.entity_id}` };
  return { name, href: typeof jobId === "string" ? `/staff/jobs/${jobId}` : null };
}

function fmtTime(s: string): string {
  return new Date(s).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export function AuditTable({ rows }: { rows: AuditRow[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="@container/list rounded-lg border overflow-x-auto">
        <table className="phone-cards w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="w-10 px-1 py-2"><span className="sr-only">Details</span></th>
              <th className="px-3 py-2 font-medium">When</th>
              <th className="px-3 py-2 font-medium">What happened</th>
              <th className="px-3 py-2 font-medium">Who</th>
              <th className="px-3 py-2 font-medium">About</th>
              <th className="px-3 py-2 font-medium">IP address</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isExpanded = expanded.has(r.id);
              const item = itemOf(r);
              const label = auditLabel(r.action);
              return (
                <React.Fragment key={r.id}>
                  <tr className="border-t hover:bg-muted/20">
                    <td className="px-1 py-1 align-top narrow:flex-none narrow:self-center">
                      <button
                        type="button"
                        onClick={() => toggle(r.id)}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                        aria-expanded={isExpanded}
                        aria-label={`Details: ${label}`}
                      >
                        {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">{fmtTime(r.created_at)}</td>
                    <td className="px-3 py-2 narrow:order-1 narrow:flex-1">{label}</td>
                    <td className="px-3 py-2 text-xs">{r.actor_email ?? <span className="text-muted-foreground">Customer or automatic</span>}</td>
                    <td className="px-3 py-2 text-xs">
                      {item?.href ? (
                        <Link href={item.href} className="underline">{item.name}</Link>
                      ) : (
                        item?.name ?? "—"
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{r.ip_address ?? "—"}</td>
                  </tr>
                  {isExpanded && (
                    <tr className="bg-muted/20 border-t">
                      <td colSpan={6} className="px-4 py-2">
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                          {[
                            ...Object.entries(r.metadata ?? {}).map(([k, v]) => [words(k), typeof v === "string" ? v : JSON.stringify(v)]),
                            ["Reference", r.entity_id],
                            ["Browser", r.user_agent],
                          ]
                            .filter(([, v]) => v)
                            .map(([k, v]) => (
                              <React.Fragment key={k}>
                                <dt className="text-muted-foreground">{k}</dt>
                                <dd className="min-w-0 break-words">{v}</dd>
                              </React.Fragment>
                            ))}
                        </dl>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
    </div>
  );
}

