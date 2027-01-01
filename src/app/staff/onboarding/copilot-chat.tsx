"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Sparkles, Check } from "lucide-react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { ProposalCardView, onBrand } from "@/components/staff/setup-copilot/proposal-card";
import type { Proposal, TranscriptEntry } from "@/lib/setup-copilot-shared";
import { answerText, type SetupQuestion } from "@/lib/setup-copilot-questions";
import { trySave } from "@/lib/try-save";
import {
  applyCopilotProposal,
  undoCopilotProposal,
  dismissCopilotProposal,
  skipCopilotSetup,
  startCopilotHandoff,
  uploadCopilotLogo,
  sendCopilotInvite,
  skipCopilotInvite,
  type CopilotActionResult,
} from "./copilot-actions";
import { AiAnswers } from "./ai-answers";

// First-run setup as a chat (setup_copilot flag). The copilot asks questions;
// each answer becomes a card. Auto-tier cards arrive already saved with Undo;
// confirm-tier cards wait for Apply. "Your answers" is the AI questions as one
// form. With `branch` it is the shorter chat that sets up a branch added later.

export function CopilotChat({
  orgName,
  brandColor,
  initialSessionId,
  initialTranscript,
  initialProposals,
  resumeOnLoad = false,
  branch,
  onboarded = false,
  chatAvailable = true,
  openChat = true,
}: {
  orgName: string;
  brandColor: string;
  initialSessionId: string | null;
  initialTranscript: TranscriptEntry[];
  initialProposals: Proposal[];
  /** Back from a hand-off with news for the copilot: let it take a turn. */
  resumeOnLoad?: boolean;
  /** Setting up this later branch rather than the whole garage. */
  branch?: { id: string; name: string };
  /** Been through setup before, so the chat doesn't start by itself. */
  onboarded?: boolean;
  /** False = setup_copilot is off, so only the answers show. */
  chatAvailable?: boolean;
  /** Open on the chat rather than the answers. */
  openChat?: boolean;
}) {
  const [view, setView] = useState<"chat" | "answers">(chatAvailable && openChat ? "chat" : "answers");
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>(initialTranscript);
  const [proposals, setProposals] = useState<Proposal[]>(initialProposals);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cardPending, startCard] = useTransition();
  const kicked = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);
  const latest = useRef<HTMLDivElement>(null);

  const finished = transcript.some((t) => t.finished);
  // Only the copilot's latest question takes taps; older ones are answered.
  const lastEntry = transcript[transcript.length - 1];
  const openQuestion = !busy && lastEntry?.role === "copilot" ? lastEntry.question : undefined;

  async function send(message: string, resume = false) {
    setBusy(true);
    setError(null);
    if (message) setTranscript((t) => [...t, { role: "owner", text: message }]);
    try {
      const res = await fetch("/api/setup-copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, message, ...(resume ? { resume: true } : {}), ...(branch ? { branchId: branch.id } : {}) }),
      });
      const data = (await res.json()) as {
        error?: string;
        sessionId?: string;
        reply?: TranscriptEntry;
        proposals?: Proposal[];
      };
      if (data.sessionId) setSessionId(data.sessionId);
      if (!res.ok || !data.reply) {
        setError(data.error ?? "Something went wrong.");
        // The server drops a failed line, so take it back out and let them resend.
        if (message) {
          setTranscript((t) => t.slice(0, -1));
          setInput((typed) => [message, typed].filter(Boolean).join("\n"));
        }
        return;
      }
      setTranscript((t) => [...t, data.reply!]);
      if (data.proposals) setProposals(data.proposals);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // The copilot speaks first in a brand-new chat, and again when the owner is
  // back from a hand-off (Stripe, accounting, the import).
  const kickoff = !chatAvailable ? null : resumeOnLoad ? "resume" : initialTranscript.length === 0 && !onboarded ? "start" : null;
  useEffect(() => {
    // Drop ?handoff=… so a reload doesn't look like another return.
    // A branch's chat keeps its ?branch= so a reload comes back to it.
    if (window.location.search && !branch) window.history.replaceState(null, "", window.location.pathname);
    if (kicked.current || !kickoff) return;
    kicked.current = true;
    void send("", kickoff === "resume");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    bottom.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "end" });
  }, [transcript, proposals, busy, view]);

  // The tapped answer is gone once the reply is in, so the keyboard carries on from there.
  useEffect(() => {
    const replied = transcript.length > initialTranscript.length && transcript[transcript.length - 1].role === "copilot";
    if (replied && document.activeElement === document.body) {
      latest.current?.focus({ preventScroll: true });
    }
  }, [transcript, initialTranscript]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const m = input.trim();
    if (!m || busy || finished) return;
    setInput("");
    void send(m);
  }

  function cardAction(
    fn: (s: string, p: string, edits?: unknown) => Promise<CopilotActionResult>,
    proposalId: string,
    edits?: unknown,
  ) {
    if (!sessionId) return;
    setError(null);
    startCard(async () => {
      const res = await trySave(() => fn(sessionId, proposalId, edits));
      if ("error" in res) setError(res.error);
      else setProposals(res.proposals);
    });
  }

  function run(fn: () => Promise<CopilotActionResult>) {
    if (!sessionId) return;
    setError(null);
    startCard(async () => {
      const res = await trySave(fn);
      if ("error" in res) setError(res.error);
      else setProposals(res.proposals);
    });
  }

  function startHandoff(proposalId: string) {
    if (!sessionId) return;
    setError(null);
    startCard(async () => {
      const res = await trySave(() => startCopilotHandoff(sessionId, proposalId));
      if ("error" in res) {
        setError(res.error);
        return;
      }
      setProposals(res.proposals);
      // Full navigation: Stripe and the accounting sign-in are other sites.
      window.location.assign(res.url);
    });
  }

  function skip() {
    startCard(async () => {
      const res = await trySave(() => skipCopilotSetup());
      if ("error" in res) setError(res.error);
      // Hard navigation: this page is shell-bypassed and
      // RSC navigation out of it can glitch.
      else window.location.assign("/staff");
    });
  }

  const notStarted = onboarded && transcript.length === 0 && !busy;
  const byId = new Map(proposals.map((p) => [p.id, p]));

  return (
    <main className="min-h-screen bg-ws-page text-ws-text dark">
      <div className="mx-auto flex min-h-screen max-w-2xl flex-col px-5 py-10">
        <div className="mb-1 flex items-center gap-2 text-sm text-ws-text-2">
          <Sparkles className="h-3.5 w-3.5" aria-hidden style={{ color: brandColor }} />
          {orgName}
        </div>
        <h1 className="text-2xl font-bold tracking-tight">
          {onboarded ? "Edit your AI setup" : <>Let&apos;s set up {branch?.name ?? orgName}</>}
        </h1>
        {branch ? (
          <p className="mt-1.5 text-sm text-ws-text-2">
            I&apos;m Val, AI Garage&apos;s AI helper, with a few questions about this branch only. Your other branches
            don&apos;t change, and automatic messages to its
            customers stay off until you go live there.{" "}
            <a href="/staff/settings?tab=booking" className="underline hover:text-ws-text">
              Use Settings instead
            </a>
            {" · "}
            <a href="/staff" className="underline hover:text-ws-text">
              Finish later
            </a>
          </p>
        ) : (
          <p className="mt-1.5 text-sm text-ws-text-2">
            {view === "answers" ? (
              <>
                These answers make messages written by AI sound like you and only offer what you actually do.
              </>
            ) : onboarded ? (
              <>I&apos;m Val, AI Garage&apos;s AI helper. Answer questions and I&apos;ll fill in your settings as we go.</>
            ) : (
              <>
                Hi, I&apos;m Val, AI Garage&apos;s AI helper. Answer a few questions and I&apos;ll fill in your settings as we
                go. Nothing is sent to customers until you go live.
              </>
            )}{" "}
            {onboarded ? (
              <a href="/staff/settings" className="underline hover:text-ws-text">
                Back to Settings
              </a>
            ) : chatAvailable ? (
              <button type="button" onClick={skip} disabled={cardPending} className="underline hover:text-ws-text">
                Skip to dashboard
              </button>
            ) : null}
          </p>
        )}

        {chatAvailable && !branch && (
          <div className="mt-5 flex gap-2" role="group" aria-label="How to set up">
            {(["chat", "answers"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                disabled={busy || cardPending}
                onClick={() => setView(v)}
                className={
                  "min-h-11 rounded-full border px-4 text-sm disabled:opacity-50 md:min-h-8 md:px-3 " +
                  (view === v ? "border-white/70 bg-white/[0.14] text-white" : "border-white/15 text-ws-text hover:border-white/40")
                }
              >
                {v === "chat" ? "Guided chat" : "Your answers"}
              </button>
            ))}
          </div>
        )}

        {!branch && (
          <AiAnswers
            brandColor={brandColor}
            visible={view === "answers"}
            {...(onboarded
              ? {}
              : chatAvailable
                ? { savedText: "Saved. Carry on in the guided chat, or skip to your dashboard." }
                : { saveLabel: "Finish setup and open dashboard", onSaved: () => window.location.assign("/staff") })}
          />
        )}

        {/* Hidden rather than removed, so prices typed on a card aren't lost. */}
        <div className={view === "chat" ? "flex flex-1 flex-col" : "hidden"}>

        {/* Reads out what the copilot says, not every form and button that appears with it. */}
        <p role="status" className="sr-only">
          {busy ? "Thinking…" : lastEntry?.role === "copilot" ? [lastEntry.text, lastEntry.question?.prompt].filter(Boolean).join(" ") : ""}
        </p>

        <div className="mt-6 flex flex-1 flex-col gap-3">
          {transcript.map((t, i) => (
            <div key={i} ref={t === lastEntry ? latest : undefined} tabIndex={-1} className="flex flex-col gap-2 outline-none">
              {t.text && (
              <div
                className={
                  t.role === "owner"
                    ? "self-end max-w-[85%] rounded-xl bg-white/[0.08] px-3.5 py-2 text-sm"
                    : "self-start max-w-[90%] whitespace-pre-line rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-ws-text"
                }
              >
                {t.text}
              </div>
              )}
              {t.proposalIds?.map((id) => {
                const p = byId.get(id);
                return p ? (
                  <ProposalCardView
                    key={id}
                    proposal={p}
                    brandColor={brandColor}
                    disabled={cardPending}
                    onApply={(edits) => cardAction(applyCopilotProposal, id, edits)}
                    onDismiss={() => cardAction(dismissCopilotProposal, id)}
                    onUndo={() => cardAction(undoCopilotProposal, id)}
                    onStartHandoff={() => startHandoff(id)}
                    onUploadLogo={(fd) => run(() => uploadCopilotLogo(sessionId!, id, fd))}
                    onSendInvite={(i, edits) => run(() => sendCopilotInvite(sessionId!, id, i, edits))}
                    onSkipInvite={(i) => run(() => skipCopilotInvite(sessionId!, id, i))}
                  />
                ) : null;
              })}
              {t.question && (
                <QuestionView
                  question={t.question}
                  open={t === lastEntry && openQuestion !== undefined}
                  brandColor={brandColor}
                  onAnswer={(picked) => void send(answerText(t.question!, picked))}
                />
              )}
            </div>
          ))}
          {busy && (
            <div className="self-start flex items-center gap-2 text-xs text-ws-text-3">
              <AigSpinner className="h-3.5 w-3.5" /> Thinking…
            </div>
          )}
          {notStarted && (
            <div className="rounded-xl border border-white/12 bg-white/[0.02] p-4">
              <p className="text-sm text-ws-text">
                Val goes through setup with you, from VAT and opening hours to prices, team and card payments. It
                skips what&apos;s already set.
              </p>
              <button
                type="button"
                onClick={() => void send("")}
                className="mt-3 min-h-11 rounded-lg px-4 py-2.5 text-sm font-semibold"
                style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
              >
                Start guided chat
              </button>
            </div>
          )}
          <div ref={bottom} />
        </div>

        {error && <p role="alert" className="mt-3 text-sm text-red-400">{error}</p>}

        {notStarted ? null : finished ? (
          <button
            type="button"
            onClick={() => window.location.assign("/staff")}
            className="mt-5 min-h-11 rounded-lg px-4 py-2.5 text-sm font-semibold"
            style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
          >
            Go to your dashboard
          </button>
        ) : (
          <form onSubmit={submit} className="sticky bottom-0 mt-5 flex gap-2 bg-ws-page py-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) submit(e);
              }}
              rows={2}
              maxLength={1000}
              placeholder={openQuestion?.otherPlaceholder ?? (openQuestion ? "Or type your own answer…" : "Type your answer…")}
              aria-label="Your answer"
              className="flex-1 resize-none rounded-lg border border-white/12 bg-white/[0.04] px-3 py-2 text-base placeholder:text-ws-text-3 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/70 md:text-sm"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="rounded-lg px-4 text-sm font-semibold disabled:opacity-40"
              style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
            >
              Send
            </button>
          </form>
        )}
        </div>
      </div>
    </main>
  );
}

// A question with tappable answers. Single choice sends on tap; pick-all-that-
// apply toggles chips and sends with Done. Typing in the box below still works.
function QuestionView({
  question: q,
  open,
  brandColor,
  onAnswer,
}: {
  question: SetupQuestion;
  open: boolean;
  brandColor: string;
  onAnswer: (picked: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (label: string) =>
    setPicked((p) => (p.includes(label) ? p.filter((x) => x !== label) : [...p, label]));

  return (
    <div className="self-start w-full max-w-[90%] rounded-xl border border-white/12 bg-white/[0.02] p-3.5">
      <p className="text-sm font-semibold text-ws-text">{q.prompt}</p>
      {open && (
        <>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={q.prompt}>
            {q.choices.map((c) => {
              const on = picked.includes(c.label);
              return (
                <button
                  key={c.label}
                  type="button"
                  aria-pressed={q.mode === "multi" ? on : undefined}
                  onClick={() => (q.mode === "multi" ? toggle(c.label) : onAnswer([c.label]))}
                  className="min-h-11 rounded-full border px-4 text-sm transition-colors hover:border-white/40 md:min-h-8 md:px-3"
                  // Selected chips use white, not the brand colour: the default
                  // brand colour is a dark grey that vanishes on this background.
                  style={
                    on
                      ? { backgroundColor: "rgba(255,255,255,0.14)", borderColor: "rgba(255,255,255,0.7)", color: "#fff" }
                      : { borderColor: "rgba(255,255,255,0.15)", color: "var(--color-ws-text)" }
                  }
                >
                  {on && <Check className="-ml-0.5 mr-1 inline h-3.5 w-3.5" />}
                  {c.label}
                </button>
              );
            })}
          </div>
          {q.mode === "multi" && (
            <button
              type="button"
              onClick={() => onAnswer(picked)}
              disabled={picked.length === 0}
              className="mt-3 min-h-11 rounded-md border border-white/20 px-4 text-sm font-semibold disabled:opacity-40 md:min-h-8 md:px-3 md:text-xs"
              style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
            >
              Done{picked.length > 0 ? ` (${picked.length})` : ""}
            </button>
          )}
        </>
      )}
      {open && q.help && <p className="mt-3 text-xs leading-relaxed text-ws-text-2">{q.help}</p>}
    </div>
  );
}
