"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Send } from "lucide-react";
import {
  applyCopilotProposal,
  dismissCopilotProposal,
  undoCopilotProposal,
  startCopilotHandoff,
  uploadCopilotLogo,
  sendCopilotInvite,
  skipCopilotInvite,
  type CopilotActionResult,
} from "@/app/staff/onboarding/copilot-actions";
import { ProposalCardView } from "@/components/staff/setup-copilot/proposal-card";
import { openBranchSetup } from "@/components/staff/setup-copilot/open-branch-setup";
import { cardAsText } from "@/lib/setup-copilot-shared";
import { SUGGESTIONS } from "@/lib/support-suggestions";
import { trySave } from "@/lib/try-save";
import type { ChatMsg } from "../support-panel";

// What the assistant is told about its earlier answer: the text, and where any
// change it suggested got to ("and Sunday too" needs to know).
const CARD_STATUS = { pending: "waiting for Apply", applied: "applied", dismissed: "dismissed", undone: "undone" } as const;
function historyBody(m: ChatMsg): string {
  const cards = m.cards?.proposals.map((p) => `[Card, ${CARD_STATUS[p.status]}: ${cardAsText(p.card)}]`) ?? [];
  return [m.body, ...cards].join("\n");
}

export function AssistChat({
  pathname,
  brandColor,
  onBrand,
  messages,
  setMessages,
  unread,
  onEscalate,
  onOpenUnread,
  prefill,
  onPrefillConsumed,
}: {
  pathname: string;
  brandColor: string;
  onBrand: string;
  messages: ChatMsg[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMsg[]>>;
  unread: number;
  onEscalate: () => void;
  onOpenUnread: () => void;
  prefill?: string | null;
  onPrefillConsumed?: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState(false);
  const [cardPending, startCard] = useTransition();
  const [cardError, setCardError] = useState<{ index: number; text: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Pre-filled question from a deep link (setup checklist "Ask AI"). Fills
  // the draft only — the user reads it and presses send themselves.
  useEffect(() => {
    if (!prefill) return;
    queueMicrotask(() => {
      setDraft(prefill.slice(0, 500));
      onPrefillConsumed?.();
      inputRef.current?.focus();
    });
  }, [prefill, onPrefillConsumed]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages.length, thinking]);

  async function ask(q: string) {
    const question = q.trim();
    if (!question || thinking) return;
    // Prior turns (minus the canned welcome bubble) let the assistant handle
    // follow-ups; the server re-sanitises and caps at 8.
    const history = messages
      .slice(1)
      .slice(-8)
      .map((m) => ({ role: m.role, body: historyBody(m) }));
    setMessages((m) => [...m, { role: "user", body: question }]);
    setDraft("");
    setThinking(true);
    try {
      const res = await fetch("/api/support/assist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, path: pathname, history }),
      });
      const data = (await res.json()) as {
        answer?: string;
        sources?: { label: string; href: string }[];
        cards?: ChatMsg["cards"];
        error?: string;
      };
      if (!res.ok || !data.answer) {
        setMessages((m) => [
          ...m,
          { role: "assistant", body: data.error ?? "The assistant isn't available right now. You can still raise a ticket." },
        ]);
      } else {
        setMessages((m) => [
          ...m,
          { role: "assistant", body: data.answer!, source: data.sources?.[0], cards: data.cards },
        ]);
      }
    } catch {
      setMessages((m) => [
        ...m,
        { role: "assistant", body: "The assistant isn't available right now. You can still raise a ticket." },
      ]);
    } finally {
      setThinking(false);
    }
  }

  function cardAction(
    index: number,
    fn: (sessionId: string, proposalId: string, edits?: unknown) => Promise<CopilotActionResult>,
    proposalId: string,
    edits?: unknown,
  ) {
    const sessionId = messages[index]?.cards?.sessionId;
    if (!sessionId) return;
    setCardError(null);
    startCard(async () => {
      try {
        const res = await fn(sessionId, proposalId, edits);
        if ("error" in res) return setCardError({ index, text: res.error });
        setMessages((all) => all.map((m, i) => (i === index ? { ...m, cards: { sessionId, proposals: res.proposals } } : m)));
      } catch {
        setCardError({ index, text: "Couldn't reach the server. Check your connection and try again." });
      }
    });
  }

  // Stripe and the accounting sign-in are other sites, so a full navigation.
  function startHandoff(index: number, proposalId: string) {
    const sessionId = messages[index]?.cards?.sessionId;
    if (!sessionId) return;
    setCardError(null);
    startCard(async () => {
      const res = await trySave(() => startCopilotHandoff(sessionId, proposalId));
      if ("error" in res) return setCardError({ index, text: res.error });
      window.location.assign(res.url);
    });
  }

  function setUpBranch(index: number, locationId: string) {
    setCardError(null);
    startCard(async () => {
      const res = await openBranchSetup(locationId);
      if (res.error) setCardError({ index, text: res.error });
    });
  }

  const segment = pathname.split("/")[2] ?? "";
  const suggestions = SUGGESTIONS[segment] ?? SUGGESTIONS[""];
  const lastIdx = messages.length - 1;

  return (
    <>
      <p role="status" className="sr-only">
        {thinking ? "Thinking…" : lastIdx > 0 && messages[lastIdx].role === "assistant" ? messages[lastIdx].body : ""}
      </p>
      <div ref={scrollRef} className="flex max-h-[390px] min-h-[160px] flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain p-3.5 sm:min-h-[230px]">
        {messages.map((m, i) =>
          m.role === "assistant" ? (
            <div key={i} className="flex flex-col gap-2">
              <div className="flex items-start gap-2">
                <span className="mt-0.5 grid h-[22px] w-[22px] flex-none place-items-center rounded-[7px] border border-ws-border bg-ws-rail">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src="/brand/mark/aigarage-mark-on-dark.svg" alt="" className="h-[11px] w-[11px]" />
                </span>
                <div className="max-w-[84%] rounded-[10px] border border-ws-border bg-ws-hover px-[11px] py-[9px] text-sm leading-[1.55] text-ws-text">
                  {m.body}
                  {m.source && (
                    <div className="mt-2">
                      {m.source.href ? (
                        <a
                          href={m.source.href}
                          target="_blank"
                          rel="noopener"
                          className="inline-block rounded border border-ws-border bg-ws-page px-[7px] py-[3px] text-xs text-ws-text-2 no-underline hover:text-ws-text"
                        >
                          {m.source.label} ↗
                        </a>
                      ) : (
                        <span className="inline-block rounded border border-ws-border bg-ws-page px-[7px] py-[3px] text-xs text-ws-text-2">
                          {m.source.label}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {m.cards && (
                <div className="ml-[30px] flex flex-col gap-2 text-ws-text">
                  {m.cards.proposals.map((p) => (
                    <ProposalCardView
                      key={p.id}
                      proposal={p}
                      brandColor={brandColor}
                      disabled={cardPending}
                      onApply={(edits) => cardAction(i, applyCopilotProposal, p.id, edits)}
                      onDismiss={() => cardAction(i, dismissCopilotProposal, p.id)}
                      onUndo={() => cardAction(i, undoCopilotProposal, p.id)}
                      onSetUpBranch={(id) => setUpBranch(i, id)}
                      onStartHandoff={() => startHandoff(i, p.id)}
                      onUploadLogo={(fd) => cardAction(i, (s, id) => uploadCopilotLogo(s, id, fd), p.id)}
                      onSendInvite={(n, edits) => cardAction(i, (s, id) => sendCopilotInvite(s, id, n, edits), p.id)}
                      onSkipInvite={(n) => cardAction(i, (s, id) => skipCopilotInvite(s, id, n), p.id)}
                    />
                  ))}
                  {cardError?.index === i && <p role="alert" className="text-xs text-red-400">{cardError.text}</p>}
                </div>
              )}
              {/* Post-answer actions under the latest assistant answer only */}
              {i === lastIdx && i > 0 && !thinking && (
                <div className="ml-[30px] flex flex-wrap gap-1.5">
                  <ThatHelped />
                  <button
                    onClick={onEscalate}
                    className="min-h-11 rounded-full px-3 text-xs font-semibold sm:min-h-8 text-ws-text"
                    style={{
                      border: `1px solid color-mix(in srgb, ${brandColor} 55%, var(--color-ws-border))`,
                      background: `color-mix(in srgb, ${brandColor} 12%, transparent)`,
                    }}
                  >
                    Still stuck? Raise a ticket
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div
              key={i}
              className="max-w-[84%] self-end rounded-[10px] px-[11px] py-[9px] text-sm leading-normal text-ws-text"
              style={{
                background: `color-mix(in srgb, ${brandColor} 17%, var(--color-ws-hover))`,
                border: `1px solid color-mix(in srgb, ${brandColor} 32%, var(--color-ws-border))`,
              }}
            >
              {m.body}
            </div>
          ),
        )}

        {thinking && (
          <div className="flex items-start gap-2">
            <span className="mt-0.5 grid h-[22px] w-[22px] flex-none place-items-center rounded-[7px] border border-ws-border bg-ws-rail">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/mark/aigarage-mark-on-dark.svg" alt="" className="h-[11px] w-[11px]" />
            </span>
            <div className="flex gap-1 rounded-[10px] border border-ws-border bg-ws-hover px-[13px] py-3">
              {[0, 1, 2].map((d) => (
                <span
                  key={d}
                  className="h-[5px] w-[5px] rounded-full bg-ws-text-2 animate-pulse motion-reduce:animate-none"
                  style={{ animationDelay: `${d * 0.2}s`, animationDuration: "1.2s" }}
                />
              ))}
            </div>
          </div>
        )}

        {messages.length === 1 && !thinking && (
          <div className="ml-[30px] flex flex-col items-start gap-1.5">
            <span className="text-xs text-ws-text-3">
              Try asking
            </span>
            {suggestions.map((q) => (
              <button
                key={q}
                onClick={() => void ask(q)}
                className="rounded-full border border-ws-border bg-ws-card min-h-11 px-3 py-[7px] text-left sm:min-h-8 text-xs text-ws-text hover:border-ws-border-2 hover:bg-ws-hover"
              >
                {q}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Input row */}
      <div className="flex gap-2 border-t border-ws-border px-3 py-2.5">
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void ask(draft)}
          placeholder="Ask anything about AI Garage…"
          aria-label="Your question"
          className="flex-1 rounded-lg border border-ws-border bg-ws-page px-[11px] py-[9px] text-[16px] text-ws-text outline-none focus-visible:border-ws-text-2 focus-visible:ring-2 focus-visible:ring-ws-text-2/40 placeholder:text-ws-text-3 sm:text-sm"
        />
        <button
          onClick={() => void ask(draft)}
          aria-label="Send"
          disabled={thinking || !draft.trim()}
          className="grid h-11 w-11 flex-none place-items-center rounded-lg disabled:opacity-40 sm:h-9 sm:w-9"
          style={{ background: brandColor, color: onBrand }}
        >
          <Send className="h-[15px] w-[15px]" />
        </button>
      </div>

      {/* Footer strip */}
      <div className="flex items-center justify-between border-t border-ws-border bg-ws-page px-3.5 py-[7px]">
        <span className="text-xs text-ws-text-3">The assistant can see which page you&apos;re on.</span>
        {unread > 0 && (
          <button onClick={onOpenUnread} className="min-h-11 flex-none text-xs text-ws-amber sm:min-h-0">
            {unread} new {unread === 1 ? "reply" : "replies"}
          </button>
        )}
      </div>
    </>
  );
}

// "That helped" dismisses its own row (design specifies the chip, no action).
function ThatHelped() {
  const [helped, setHelped] = useState(false);
  if (helped) return <span role="status" className="px-1 py-1.5 text-xs text-ws-green">Glad it helped ✓</span>;
  return (
    <button
      onClick={() => setHelped(true)}
      className="min-h-11 rounded-full border border-ws-border px-3 text-xs text-ws-text-2 sm:min-h-8 hover:bg-ws-hover hover:text-ws-text"
    >
      That helped
    </button>
  );
}
