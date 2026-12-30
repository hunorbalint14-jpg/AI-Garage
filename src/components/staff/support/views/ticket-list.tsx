"use client";

import { useEffect, useState } from "react";
import type { SupportTicket } from "@/lib/support-tickets-shared";
import { TYPE_LABELS, shortTicketRef } from "@/lib/support-tickets-shared";
import { listMyTicketsAction } from "@/app/staff/support-widget/actions";
import { StatusPill } from "../status-pill";

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "yesterday" : `${d}d ago`;
}

export function TicketList({
  onBack,
  onOpen,
}: {
  onBack: () => void;
  onOpen: (ticketId: string) => void;
}) {
  const [rows, setRows] = useState<SupportTicket[] | null>(null);
  const [unreadIds, setUnreadIds] = useState<Set<string>>(new Set());

  const [failed, setFailed] = useState(false);

  function load() {
    listMyTicketsAction().then(
      (r) => {
        setRows(r.rows);
        setUnreadIds(new Set(r.unreadTicketIds));
      },
      () => setFailed(true),
    );
  }
  useEffect(load, []);

  return (
    <div className="flex flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-3.5">
      <button
        onClick={onBack}
        className="min-h-11 self-start text-xs text-ws-text-2 hover:text-ws-text sm:min-h-6"
      >
        ← Back to the chat
      </button>
      <h2 className="text-sm font-semibold text-ws-text">Your tickets</h2>

      {failed ? (
        <div className="flex flex-col items-center gap-2 py-6 text-xs text-ws-text-2">
          <p role="alert">Your tickets couldn&apos;t be loaded.</p>
          <button
            onClick={() => {
              setFailed(false);
              load();
            }}
            className="min-h-11 rounded-md border border-ws-border px-3 text-ws-text hover:bg-ws-hover sm:min-h-8"
          >
            Try again
          </button>
        </div>
      ) : rows === null ? (
        <div role="status" className="py-6 text-center text-xs text-ws-text-3">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="py-6 text-center text-xs text-ws-text-2">
          No tickets yet. Raise one from the chat when you&apos;re stuck.
        </div>
      ) : (
        <div>
          {rows.map((t) => (
            <button
              key={t.id}
              onClick={() => onOpen(t.id)}
              className="block w-full border-t border-ws-hover px-1 py-2.5 text-left first:border-t-0 hover:bg-ws-hover"
            >
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-ws-text-3">{shortTicketRef(t.id)}</span>
                <StatusPill status={t.status} />
                {unreadIds.has(t.id) && (
                  <span className="rounded-full border border-ws-amber-border bg-ws-amber-bg px-1.5 py-px text-xs text-ws-amber">
                    New reply
                  </span>
                )}
                <span className="ml-auto flex-none text-xs text-ws-text-3">
                  {relativeTime(t.last_activity_at)}
                </span>
              </div>
              <div className="mt-1 truncate text-sm font-medium text-ws-text">{t.subject}</div>
              <div className="mt-0.5 text-xs text-ws-text-3">
                {TYPE_LABELS[t.type]}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
