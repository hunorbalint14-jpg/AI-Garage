"use client";

import { useState, useTransition } from "react";
import { Send } from "lucide-react";
import type { SupportTicket, SupportTicketMessage } from "@/lib/support-tickets-shared";
import { TYPE_LABELS, shortTicketRef, isTerminalForStaff } from "@/lib/support-tickets-shared";
import { replyToTicketAction } from "@/app/staff/support-widget/actions";
import { trySave } from "@/lib/try-save";
import { StatusPill } from "../status-pill";

function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function TicketThread({
  thread,
  brandColor,
  onBrand,
  onBack,
  onReloaded,
}: {
  thread: { ticket: SupportTicket; messages: SupportTicketMessage[] } | null;
  brandColor: string;
  onBrand: string;
  onBack: () => void;
  onReloaded: (ticketId: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!thread) {
    return (
      <div role="status" className="p-6 text-center text-xs text-ws-text-3">Loading…</div>
    );
  }

  const { ticket, messages } = thread;
  const terminal = isTerminalForStaff(ticket.status);

  function sendReply() {
    const body = draft.trim();
    if (!body || pending) return;
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("body", body);
      const result = await trySave(() => replyToTicketAction(ticket.id, fd));
      if ("error" in result) setError(result.error);
      else {
        setDraft("");
        onReloaded(ticket.id); // refetch the thread (and status flip)
      }
    });
  }

  return (
    <>
      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain p-3.5">
        <button
          onClick={onBack}
          className="min-h-11 self-start text-xs text-ws-text-2 hover:text-ws-text sm:min-h-6"
        >
          ← All tickets
        </button>
        <div>
          <h2 className="text-sm font-semibold text-ws-text">{ticket.subject}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-ws-text-3">{shortTicketRef(ticket.id)}</span>
            <StatusPill status={ticket.status} />
            <span className="text-xs text-ws-text-3">
              {TYPE_LABELS[ticket.type]} · {fmtWhen(ticket.created_at)}
            </span>
          </div>
        </div>

        {messages.map((m) => {
          const fromPlatform = m.author_kind === "platform_admin";
          return (
            <div
              key={m.id}
              className="rounded-[10px] px-[11px] py-[9px]"
              style={
                fromPlatform
                  ? {
                      border: `1px solid color-mix(in srgb, ${brandColor} 30%, var(--color-ws-border))`,
                      background: `color-mix(in srgb, ${brandColor} 7%, var(--color-ws-card))`,
                    }
                  : { border: "1px solid var(--color-ws-border)", background: "var(--color-ws-hover)" }
              }
            >
              <div className="mb-1 flex items-center justify-between gap-2">
                <span
                  className="text-xs font-semibold"
                  style={{ color: fromPlatform ? "var(--color-ws-text)" : "var(--color-ws-text-2)" }}
                >
                  {fromPlatform ? "AI Garage Support" : m.author_name ?? "Team member"}
                </span>
                <span className="text-xs text-ws-text-3">{fmtWhen(m.created_at)}</span>
              </div>
              <p className="m-0 whitespace-pre-wrap text-sm leading-[1.55] text-ws-text">
                {m.body}
              </p>
            </div>
          );
        })}

        {ticket.status === "resolved" && (
          <div className="text-center text-xs text-ws-text-3">
            Resolved. Replying opens it again.
          </div>
        )}
      </div>

      {terminal ? (
        <div className="border-t border-ws-border px-3.5 py-3 text-center text-xs text-ws-text-3">
          This ticket is closed. Raise a new one if you need more help.
        </div>
      ) : (
        <div className="border-t border-ws-border px-3 py-2.5">
          <div className="flex gap-2">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendReply()}
              placeholder="Reply to the team…"
              aria-label="Your reply"
              className="flex-1 rounded-lg border border-ws-border bg-ws-page px-[11px] py-[9px] text-[16px] text-ws-text outline-none focus-visible:border-ws-text-2 focus-visible:ring-2 focus-visible:ring-ws-text-2/40 placeholder:text-ws-text-3 sm:text-sm"
            />
            <button
              onClick={sendReply}
              disabled={pending || !draft.trim()}
              aria-label="Send reply"
              className="grid h-11 w-11 sm:h-9 sm:w-9 flex-none place-items-center rounded-lg disabled:opacity-50"
              style={{ background: brandColor, color: onBrand }}
            >
              <Send className="h-[15px] w-[15px]" />
            </button>
          </div>
          {error && <p role="alert" className="mb-0 mt-1.5 text-xs text-ws-red">{error}</p>}
        </div>
      )}
    </>
  );
}
