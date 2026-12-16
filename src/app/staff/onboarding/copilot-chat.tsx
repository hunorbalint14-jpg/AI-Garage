"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Sparkles, Check, Undo2, X, ExternalLink, Send, Upload } from "lucide-react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import {
  ACCOUNTING_PROVIDERS,
  TEAM_ROLES,
  TEAM_ROLE_IDS,
  UNDOABLE_KINDS,
  formatDuration,
  parsePrice,
  type HandoffPayload,
  type InviteDraft,
  type Proposal,
  type ServiceDraft,
  type TeamRole,
  type TranscriptEntry,
} from "@/lib/setup-copilot-shared";
import { answerText, type SetupQuestion } from "@/lib/setup-copilot-questions";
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

// Text colour that stays readable on the org's brand colour (the default brand
// colour is a dark grey, where black text disappears).
function onBrand(hex: string): string {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "#000";
  const [r, g, b] = m.slice(1).map((h) => parseInt(h, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5 ? "#000" : "#fff";
}

// First-run setup as a chat (setup_copilot flag). The copilot asks questions;
// each answer becomes a card. Auto-tier cards arrive already saved with Undo;
// confirm-tier cards wait for Apply. The forms stay one link away.

export function CopilotChat({
  orgName,
  brandColor,
  initialSessionId,
  initialTranscript,
  initialProposals,
  resumeOnLoad = false,
}: {
  orgName: string;
  brandColor: string;
  initialSessionId: string | null;
  initialTranscript: TranscriptEntry[];
  initialProposals: Proposal[];
  /** Back from a hand-off with news for the copilot: let it take a turn. */
  resumeOnLoad?: boolean;
}) {
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>(initialTranscript);
  const [proposals, setProposals] = useState<Proposal[]>(initialProposals);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cardPending, startCard] = useTransition();
  const kicked = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);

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
        body: JSON.stringify({ sessionId, message, ...(resume ? { resume: true } : {}) }),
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
          setInput(message);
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
  const kickoff = initialTranscript.length === 0 ? "start" : resumeOnLoad ? "resume" : null;
  useEffect(() => {
    // Drop ?handoff=… so a reload doesn't look like another return.
    if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
    if (kicked.current || !kickoff) return;
    kicked.current = true;
    void send("", kickoff === "resume");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [transcript, proposals, busy]);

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
      const res = await fn(sessionId, proposalId, edits);
      if ("error" in res) setError(res.error);
      else setProposals(res.proposals);
    });
  }

  function run(fn: () => Promise<CopilotActionResult>) {
    if (!sessionId) return;
    setError(null);
    startCard(async () => {
      const res = await fn();
      if ("error" in res) setError(res.error);
      else setProposals(res.proposals);
    });
  }

  function startHandoff(proposalId: string) {
    if (!sessionId) return;
    setError(null);
    startCard(async () => {
      const res = await startCopilotHandoff(sessionId, proposalId);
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
      const res = await skipCopilotSetup();
      if ("error" in res) setError(res.error);
      // Hard navigation, as in the survey form: this page is shell-bypassed and
      // RSC navigation out of it can glitch.
      else window.location.assign("/staff");
    });
  }

  const byId = new Map(proposals.map((p) => [p.id, p]));

  return (
    <div className="min-h-screen bg-[#0e1014] text-[#e6e8eb] dark">
      <div className="mx-auto flex min-h-screen max-w-2xl flex-col px-5 py-10">
        <div className="mb-1 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-[#5a6170]">
          <Sparkles className="h-3.5 w-3.5" style={{ color: brandColor }} />
          {orgName}
        </div>
        <h1 className="text-2xl font-bold tracking-tight">Let&apos;s set up {orgName}</h1>
        <p className="mt-1.5 text-sm text-[#9aa1ad]">
          Answer a few questions and I&apos;ll fill in your settings as we go. Nothing is sent to customers until you go
          live.{" "}
          <a href="/staff/onboarding?mode=forms" className="underline hover:text-[#e6e8eb]">
            Use the forms instead
          </a>
          {" · "}
          <button type="button" onClick={skip} disabled={cardPending} className="underline hover:text-[#e6e8eb]">
            Skip to dashboard
          </button>
        </p>

        <div className="mt-6 flex flex-1 flex-col gap-3" aria-live="polite">
          {transcript.map((t, i) => (
            <div key={i} className="flex flex-col gap-2">
              {t.text && (
              <div
                className={
                  t.role === "owner"
                    ? "self-end max-w-[85%] rounded-xl bg-white/[0.08] px-3.5 py-2 text-sm"
                    : "self-start max-w-[90%] whitespace-pre-line rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-[#c2c7cf]"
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
            <div className="self-start flex items-center gap-2 text-xs text-[#5a6170]">
              <AigSpinner className="h-3.5 w-3.5" /> Thinking…
            </div>
          )}
          <div ref={bottom} />
        </div>

        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

        {finished ? (
          <button
            type="button"
            onClick={() => window.location.assign("/staff")}
            className="mt-5 rounded-lg px-4 py-2.5 text-sm font-semibold"
            style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
          >
            Go to your dashboard
          </button>
        ) : (
          <form onSubmit={submit} className="sticky bottom-0 mt-5 flex gap-2 bg-[#0e1014] py-2">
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
              disabled={busy}
              className="flex-1 resize-none rounded-lg border border-white/12 bg-white/[0.04] px-3 py-2 text-sm placeholder:text-[#5a6170] focus:border-white/30 focus:outline-none disabled:opacity-50"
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
  );
}

function ProposalCardView({
  proposal: p,
  brandColor,
  disabled,
  onApply,
  onDismiss,
  onUndo,
  onStartHandoff,
  onUploadLogo,
  onSendInvite,
  onSkipInvite,
}: {
  proposal: Proposal;
  brandColor: string;
  disabled: boolean;
  onApply: (edits?: unknown) => void;
  onDismiss: () => void;
  onUndo: () => void;
  onStartHandoff: () => void;
  onUploadLogo: (fd: FormData) => void;
  onSendInvite: (index: number, edits: { name: string; email: string; role: TeamRole }) => void;
  onSkipInvite: (index: number) => void;
}) {
  const btn = "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-40";
  if (p.payload.kind === "handoff") {
    return (
      <HandoffCard
        proposal={p}
        handoff={p.payload}
        brandColor={brandColor}
        disabled={disabled}
        onStart={onStartHandoff}
        onUpload={onUploadLogo}
        onLater={onDismiss}
      />
    );
  }
  if (p.payload.kind === "team_invites") {
    return (
      <InvitesCard
        title={p.card.title}
        status={p.status}
        invites={p.payload.invites}
        brandColor={brandColor}
        disabled={disabled}
        onSend={onSendInvite}
        onSkip={onSkipInvite}
        onDismiss={onDismiss}
      />
    );
  }
  if (p.payload.kind === "services" && p.status === "pending") {
    return (
      <PriceListCard
        title={p.card.title}
        items={p.payload.items}
        pricesIncludeVat={p.payload.pricesIncludeVat}
        brandColor={brandColor}
        disabled={disabled}
        error={p.error}
        onApply={onApply}
        onDismiss={onDismiss}
      />
    );
  }
  return (
    <div className="self-start w-full max-w-[90%] rounded-xl border border-white/12 bg-white/[0.02] p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{p.card.title}</span>
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#5a6170]">
          {p.status === "applied" ? "Saved" : p.status === "undone" ? "Undone" : p.status === "dismissed" ? "Dismissed" : "Check and apply"}
        </span>
      </div>
      <dl className="grid grid-cols-[minmax(0,10rem)_1fr] gap-x-3 gap-y-1 text-[13px]">
        {p.card.lines.map((l) => (
          <div key={l.label} className="contents">
            <dt className="text-[#9aa1ad]">{l.label}</dt>
            <dd className="text-[#e6e8eb]">{l.value}</dd>
          </div>
        ))}
      </dl>
      {p.error && <p className="mt-2 text-xs text-red-400">Couldn&apos;t save automatically: {p.error}</p>}
      <div className="mt-3 flex gap-2">
        {p.status === "pending" && (
          <>
            <button type="button" onClick={onApply} disabled={disabled} className={btn} style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}>
              <Check className="h-3.5 w-3.5" /> Apply
            </button>
            <button type="button" onClick={onDismiss} disabled={disabled} className={`${btn} border border-white/15 text-[#c2c7cf]`}>
              <X className="h-3.5 w-3.5" /> Dismiss
            </button>
          </>
        )}
        {p.status === "applied" && !UNDOABLE_KINDS.has(p.kind) && (
          <p className="text-xs text-[#5a6170]">Change or remove it in Settings &gt; Locations.</p>
        )}
        {p.status === "applied" && UNDOABLE_KINDS.has(p.kind) && (
          <button type="button" onClick={onUndo} disabled={disabled} className={`${btn} border border-white/15 text-[#c2c7cf]`}>
            <Undo2 className="h-3.5 w-3.5" /> Undo
          </button>
        )}
      </div>
    </div>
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
      <p className="text-sm font-semibold text-[#e6e8eb]">{q.prompt}</p>
      {open && (
        <>
          <div className="mt-3 flex flex-wrap gap-2" role={q.mode === "multi" ? "group" : "radiogroup"} aria-label={q.prompt}>
            {q.choices.map((c) => {
              const on = picked.includes(c.label);
              return (
                <button
                  key={c.label}
                  type="button"
                  role={q.mode === "multi" ? "checkbox" : "radio"}
                  aria-checked={on}
                  onClick={() => (q.mode === "multi" ? toggle(c.label) : onAnswer([c.label]))}
                  className="rounded-full border px-3 py-1.5 text-[13px] transition-colors hover:border-white/40"
                  // Selected chips use white, not the brand colour: the default
                  // brand colour is a dark grey that vanishes on this background.
                  style={
                    on
                      ? { backgroundColor: "rgba(255,255,255,0.14)", borderColor: "rgba(255,255,255,0.7)", color: "#fff" }
                      : { borderColor: "rgba(255,255,255,0.15)", color: "#e6e8eb" }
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
              className="mt-3 rounded-md border border-white/20 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
              style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
            >
              Done{picked.length > 0 ? ` (${picked.length})` : ""}
            </button>
          )}
        </>
      )}
      {open && q.help && <p className="mt-3 text-xs leading-relaxed text-[#9aa1ad]">{q.help}</p>}
    </div>
  );
}

// A proposed price list the owner fills in before Apply: a price box per row
// (blank = quoted per job) and a tick to keep or drop it. The copilot never
// fills a price the owner didn't give, so most boxes start empty.
function PriceListCard({
  title,
  items,
  pricesIncludeVat,
  brandColor,
  disabled,
  error,
  onApply,
  onDismiss,
}: {
  title: string;
  items: ServiceDraft[];
  pricesIncludeVat: boolean | null;
  brandColor: string;
  disabled: boolean;
  error?: string;
  onApply: (edits: { rows: { price: string; include: boolean }[] }) => void;
  onDismiss: () => void;
}) {
  const [rows, setRows] = useState(() => items.map((it) => ({ price: it.price === null ? "" : it.price.toFixed(2), include: true })));
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  const bad = rows.map((r) => r.include && "error" in parsePrice(r.price));
  const kept = rows.filter((r) => r.include).length;
  const btn = "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-40";

  return (
    <div className="self-start w-full max-w-[90%] rounded-xl border border-white/12 bg-white/[0.02] p-3.5">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{title}</span>
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#5a6170]">Add prices and apply</span>
      </div>
      <p className="mb-3 text-xs text-[#9aa1ad]">
        Type what you charge{pricesIncludeVat === null ? "" : pricesIncludeVat ? ", including VAT" : ", before VAT"}. Leave a
        price blank for work you quote per job. You can change times and prices later on the Services page.
      </p>
      <ul className="flex flex-col gap-2">
        {items.map((it, i) => (
          <li key={it.name} className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${rows[i].include ? "" : "opacity-45"}`}>
            <label className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={rows[i].include}
                onChange={(e) => set(i, { include: e.target.checked })}
                disabled={disabled}
                className="h-3.5 w-3.5 accent-white"
              />
              <span className="truncate text-[#e6e8eb]">{it.name}</span>
              <span className="shrink-0 text-xs text-[#5a6170]">{formatDuration(it.durationMinutes)}</span>
            </label>
            <div className="flex items-center gap-1">
              <span className="text-sm text-[#9aa1ad]">£</span>
              <input
                inputMode="decimal"
                value={rows[i].price}
                onChange={(e) => set(i, { price: e.target.value })}
                disabled={disabled || !rows[i].include}
                placeholder="Quote"
                aria-label={`Price for ${it.name}`}
                aria-invalid={bad[i] || undefined}
                className={`w-24 rounded-md border bg-white/[0.04] px-2 py-1 text-right text-sm placeholder:text-[#5a6170] focus:outline-none ${bad[i] ? "border-red-400" : "border-white/12 focus:border-white/30"}`}
              />
            </div>
            {it.hint && <p className="w-full pl-5 text-[11px] text-[#5a6170]">{it.hint}</p>}
          </li>
        ))}
      </ul>
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={() => onApply({ rows })}
          disabled={disabled || kept === 0 || bad.some(Boolean)}
          className={btn}
          style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
        >
          <Check className="h-3.5 w-3.5" /> Apply{kept > 0 && kept < items.length ? ` (${kept})` : ""}
        </button>
        <button type="button" onClick={onDismiss} disabled={disabled} className={`${btn} border border-white/15 text-[#c2c7cf]`}>
          <X className="h-3.5 w-3.5" /> Dismiss
        </button>
      </div>
    </div>
  );
}

const cardBox = "self-start w-full max-w-[90%] rounded-xl border border-white/12 bg-white/[0.02] p-3.5";
const smallBtn = "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-40";

function CardHeader({ title, tag }: { title: string; tag: string }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <span className="text-sm font-semibold">{title}</span>
      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#5a6170]">{tag}</span>
    </div>
  );
}

// A step only the owner can do. Stripe, accounting and the import leave the
// chat and come back to it; the logo uploads right here.
function HandoffCard({
  proposal: p,
  handoff: h,
  brandColor,
  disabled,
  onStart,
  onUpload,
  onLater,
}: {
  proposal: Proposal;
  handoff: HandoffPayload;
  brandColor: string;
  disabled: boolean;
  onStart: () => void;
  onUpload: (fd: FormData) => void;
  onLater: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const pending = p.status === "pending";
  const tag = p.status === "applied" ? "Done" : p.status === "dismissed" ? "Later" : "Your step";
  const label =
    h.target === "stripe"
      ? "Connect Stripe"
      : h.target === "accounting"
        ? `Connect ${ACCOUNTING_PROVIDERS[h.provider ?? "xero"]}`
        : h.target === "import"
          ? "Open the import"
          : "Upload logo";
  return (
    <div className={cardBox}>
      <CardHeader title={p.card.title} tag={tag} />
      {p.card.lines.map((l) => (
        <p key={l.label} className="text-[13px] text-[#c2c7cf]">
          {l.value}
        </p>
      ))}
      {pending && h.target === "logo" && (
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          aria-label="Logo file"
          disabled={disabled}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="mt-3 block w-full text-xs text-[#9aa1ad] file:mr-3 file:rounded-md file:border file:border-white/15 file:bg-transparent file:px-2.5 file:py-1 file:text-xs file:text-[#e6e8eb]"
        />
      )}
      {pending && (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={disabled || (h.target === "logo" && !file)}
            onClick={() => {
              if (h.target !== "logo") return onStart();
              if (!file) return;
              const fd = new FormData();
              fd.set("logo", file);
              onUpload(fd);
            }}
            className={smallBtn}
            style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
          >
            {h.target === "logo" ? <Upload className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />} {label}
          </button>
          <button type="button" onClick={onLater} disabled={disabled} className={`${smallBtn} border border-white/15 text-[#c2c7cf]`}>
            Later
          </button>
        </div>
      )}
    </div>
  );
}

// Drafted team invites. Nothing is emailed until the owner presses a row's
// Send; they can fix the name, address or role first.
function InvitesCard({
  title,
  status,
  invites,
  brandColor,
  disabled,
  onSend,
  onSkip,
  onDismiss,
}: {
  title: string;
  status: Proposal["status"];
  invites: InviteDraft[];
  brandColor: string;
  disabled: boolean;
  onSend: (index: number, edits: { name: string; email: string; role: TeamRole }) => void;
  onSkip: (index: number) => void;
  onDismiss: () => void;
}) {
  const [rows, setRows] = useState(() => invites.map((d) => ({ name: d.name ?? "", email: d.email, role: d.role })));
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  const open = status === "pending";
  const input = "rounded-md border border-white/12 bg-white/[0.04] px-2 py-1 text-[13px] placeholder:text-[#5a6170] focus:border-white/30 focus:outline-none";
  return (
    <div className={cardBox}>
      <CardHeader title={title} tag={status === "applied" ? "Done" : status === "dismissed" ? "Dismissed" : "Send each one"} />
      <p className="mb-3 text-xs text-[#9aa1ad]">Nothing is emailed until you press Send. Each person gets a link to set their own password.</p>
      <ul className="flex flex-col gap-3">
        {invites.map((d, i) => {
          const editable = open && d.status === "draft";
          return (
            <li key={`${d.email}-${i}`} className={`flex flex-col gap-1.5 ${d.status === "skipped" ? "opacity-45" : ""}`}>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={rows[i].name}
                  onChange={(e) => set(i, { name: e.target.value })}
                  disabled={!editable || disabled}
                  placeholder="Name"
                  aria-label={`Name for invite ${i + 1}`}
                  className={`${input} w-32`}
                />
                <input
                  value={rows[i].email}
                  onChange={(e) => set(i, { email: e.target.value })}
                  disabled={!editable || disabled}
                  type="email"
                  aria-label={`Email for invite ${i + 1}`}
                  className={`${input} min-w-0 flex-1`}
                />
                <select
                  value={rows[i].role}
                  onChange={(e) => set(i, { role: e.target.value as TeamRole })}
                  disabled={!editable || disabled}
                  aria-label={`Role for invite ${i + 1}`}
                  className={`${input} bg-[#14171c]`}
                >
                  {TEAM_ROLE_IDS.map((r) => (
                    <option key={r} value={r}>
                      {TEAM_ROLES[r]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                {editable ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onSend(i, rows[i])}
                      disabled={disabled || !rows[i].email.trim()}
                      className={smallBtn}
                      style={{ backgroundColor: brandColor, color: onBrand(brandColor) }}
                    >
                      <Send className="h-3.5 w-3.5" /> Send invite
                    </button>
                    <button type="button" onClick={() => onSkip(i)} disabled={disabled} className={`${smallBtn} border border-white/15 text-[#c2c7cf]`}>
                      Skip
                    </button>
                  </>
                ) : (
                  <span className="text-xs text-[#9aa1ad]">{d.status === "sent" ? "Invite sent" : d.status === "skipped" ? "Skipped" : "Not sent"}</span>
                )}
                {d.error && <span className="text-xs text-red-400">{d.error}</span>}
              </div>
            </li>
          );
        })}
      </ul>
      {open && invites.every((d) => d.status === "draft") && (
        <button type="button" onClick={onDismiss} disabled={disabled} className={`${smallBtn} mt-3 border border-white/15 text-[#c2c7cf]`}>
          <X className="h-3.5 w-3.5" /> Dismiss all
        </button>
      )}
    </div>
  );
}
