"use client";

import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";

export type CampaignDetail = {
  subject: string;
  firstSentAt: string;
  lastSentAt: string;
  emailSent: number;
  smsSent: number;
  whatsappSent: number;
  failed: number;
  delivered: number;
  opened: number;
  clicked: number;
  emailBody: string | null;
  smsBody: string | null;
  failures: { recipient: string; channel: string; reason: string }[];
};

function pct(num: number, denom: number) {
  if (!denom) return "—";
  return `${Math.round((num / denom) * 100)}%`;
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function CampaignHistory({ campaigns }: { campaigns: CampaignDetail[] }) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  return (
    <div className="@container/list overflow-x-auto rounded-lg border">
      <table className="phone-cards w-full text-sm">
        <thead className="bg-muted/50 text-left">
          <tr>
            <th className="w-8 px-2 py-2" />
            <th className="px-4 py-2 font-medium">Date</th>
            <th className="px-4 py-2 font-medium">Subject</th>
            <th className="px-4 py-2 font-medium text-right">Sent</th>
            <th className="px-4 py-2 font-medium text-right">Delivered</th>
            <th className="px-4 py-2 font-medium text-right">Opened</th>
            <th className="px-4 py-2 font-medium text-right">Clicked</th>
            <th className="px-4 py-2 font-medium text-right">Failed</th>
          </tr>
        </thead>
        <tbody>
          {campaigns.map((c, idx) => {
            const sent = c.emailSent + c.smsSent + c.whatsappSent;
            const openBase = c.delivered || c.emailSent;
            const isOpen = openIdx === idx;
            return (
              <Fragment key={`${c.subject}-${idx}`}>
                <tr
                  className="border-t cursor-pointer hover:bg-muted/30"
                  onClick={() => setOpenIdx(isOpen ? null : idx)}
                >
                  <td className="px-2 py-2 text-muted-foreground narrow:flex-none narrow:self-center">
                    {/* The click bubbles to the row, which opens it. */}
                    <button type="button" aria-expanded={isOpen} aria-label={`Show campaign: ${c.subject}`} className="grid h-8 w-8 place-items-center pointer-coarse:h-11 pointer-coarse:w-11">
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </td>
                  <td
                    className="px-4 py-2 text-muted-foreground whitespace-nowrap"
                    title={formatDateTime(c.lastSentAt)}
                  >
                    {formatDateTime(c.lastSentAt)}
                  </td>
                  <td className="px-4 py-2 narrow:order-1 narrow:flex-1">
                    {c.subject}
                  </td>
                  <td
                    data-label="Sent"
                    className="px-4 py-2 text-right tabular-nums"
                    title={`${c.emailSent} email · ${c.smsSent} SMS · ${c.whatsappSent} WhatsApp`}
                  >
                    {sent || "—"}
                  </td>
                  <td data-label="Delivered" className="px-4 py-2 text-right tabular-nums">
                    {c.emailSent > 0 ? (
                      <span title={`${c.delivered}/${c.emailSent} confirmed delivered`}>
                        {c.delivered}{" "}
                        <span className="text-xs text-muted-foreground">
                          ({pct(c.delivered, c.emailSent)})
                        </span>
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td data-label="Opened" className="px-4 py-2 text-right tabular-nums">
                    {c.opened > 0 ? (
                      <span title={`${c.opened} opens of ${openBase}`}>
                        {c.opened}{" "}
                        <span className="text-xs text-muted-foreground">
                          ({pct(c.opened, openBase)})
                        </span>
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td data-label="Clicked" className="px-4 py-2 text-right tabular-nums">
                    {c.clicked > 0 ? (
                      <span title={`${c.clicked} clicks of ${openBase}`}>
                        {c.clicked}{" "}
                        <span className="text-xs text-muted-foreground">
                          ({pct(c.clicked, openBase)})
                        </span>
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td data-label="Failed" className="px-4 py-2 text-right tabular-nums">
                    {c.failed > 0 ? (
                      <span className="text-ws-red">{c.failed}</span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
                {isOpen && (
                  <tr className="border-t bg-muted/20">
                    <td />
                    <td colSpan={7} className="px-4 py-4 narrow:basis-full">
                      <div className="flex flex-col gap-4">
                        <div className="grid grid-cols-1 gap-1 text-xs text-muted-foreground sm:grid-cols-3">
                          <div>
                            <span className="font-medium text-foreground">First sent:</span>{" "}
                            {formatDateTime(c.firstSentAt)}
                          </div>
                          <div>
                            <span className="font-medium text-foreground">Last sent:</span>{" "}
                            {formatDateTime(c.lastSentAt)}
                          </div>
                          <div>
                            <span className="font-medium text-foreground">Subject:</span>{" "}
                            {c.subject}
                          </div>
                        </div>

                        {c.emailBody && (
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 mb-1">
                              Email
                            </p>
                            <pre className="whitespace-pre-wrap rounded-md border bg-background px-3 py-2 text-sm font-sans">
                              {c.emailBody}
                            </pre>
                          </div>
                        )}

                        {c.smsBody && (
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 mb-1">
                              SMS
                            </p>
                            <pre className="whitespace-pre-wrap rounded-md border bg-background px-3 py-2 text-sm font-sans">
                              {c.smsBody}
                            </pre>
                          </div>
                        )}

                        {c.failures.length > 0 && (
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 mb-1 text-ws-red">
                              Didn&apos;t go out ({c.failures.length})
                            </p>
                            <ul className="space-y-1 text-xs">
                              {c.failures.map((f, i) => (
                                <li key={i} className="text-ws-red/90">
                                  {f.recipient}{" "}
                                  <span className="uppercase text-muted-foreground">({f.channel})</span> — {f.reason}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
