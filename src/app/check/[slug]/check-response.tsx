"use client";

import { useMemo, useState } from "react";

// eVHC report approval rail (#497 Phase 5). Per-finding approve/decline
// toggles driving the linked unified quote. Everything is opt-out: all
// priced findings start approved — the customer unticks what they don't
// want, exactly like the quote page's per-item flow.

import { AuthoriseFields, authoriseError } from "@/components/authorise-fields";
import { PhoneLink } from "@/components/phone-link";
import { computeTotals } from "@/lib/quote-service-shared";
import { respondToCheck } from "./actions";
import { onBrandColor } from "@/lib/brand-color";
import { trySave } from "@/lib/try-save";

export type PricedFinding = {
  inspectionItemId: string;
  quoteItemId: string;
  noVat: boolean;
  label: string;
  price: number;
  rag: "red" | "amber";
};

function formatGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

const STATUS_BANNER: Record<string, string> = {
  approved: "You've approved this work. The garage has been told and will be in touch.",
  approved_after_close: "You approved this work after the job closed. The garage will contact you to arrange it.",
  declined: "You declined this work. Contact the garage if you change your mind.",
  expired: "The approval window for this work has expired. Contact the garage to go ahead.",
  cancelled: "This quote was withdrawn by the garage. Contact them for details.",
};

export function CheckResponse({
  slug,
  token,
  primaryColor,
  quoteStatus,
  respondedAt,
  expiresAt,
  vatRate,
  findings,
  garagePhone,
}: {
  slug: string;
  token: string;
  primaryColor: string;
  quoteStatus: string;
  respondedAt: string | null;
  expiresAt: string | null;
  vatRate: number;
  findings: PricedFinding[];
  garagePhone: string | null;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set(findings.map((f) => f.quoteItemId)));
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"approved" | "declined" | null>(null);
  // Work-authorisation artefact (#503): typed name + explicit tick before approving.
  const [signedName, setSignedName] = useState("");
  const [authTicked, setAuthTicked] = useState(false);

  const totals = useMemo(() => {
    const { subtotal: sub, vat, total } = computeTotals(
      findings.filter((f) => selected.has(f.quoteItemId)).map((f) => ({ quantity: 1, unit_price: f.price, no_vat: f.noVat })),
      vatRate,
    );
    return { sub, vat, total };
  }, [findings, selected, vatRate]);

  if (quoteStatus !== "pending" || done) {
    const text = done
      ? done === "approved"
        ? STATUS_BANNER.approved
        : STATUS_BANNER.declined
      : STATUS_BANNER[quoteStatus] ?? null;
    if (!text) return null;
    return (
      <section role="status" className="rounded-lg border border-white/10 bg-white/[0.03] p-4">
        <p className="text-sm">
          {text}
          {respondedAt && !done && (
            <span className="text-gray-400">
              {" "}({new Date(respondedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })})
            </span>
          )}
        </p>
      </section>
    );
  }

  if (findings.length === 0) return null;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submitApprove() {
    const missing = selected.size === 0 ? "Tick at least one item to approve." : authoriseError(signedName, authTicked);
    if (missing) return setError(missing);
    setBusy(true);
    setError(null);
    const res = await trySave(() => respondToCheck(slug, token, { approvedQuoteItemIds: [...selected], signedName: signedName.trim() }));
    setBusy(false);
    if ("error" in res) return setError(res.error);
    if (res.depositUrl) {
      window.location.href = res.depositUrl;
      return;
    }
    setDone("approved");
  }

  async function submitDecline() {
    setBusy(true);
    setError(null);
    const res = await trySave(() => respondToCheck(slug, token, { declineReason: reason.trim() || null }));
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setDone("declined");
  }

  return (
    <section className="rounded-lg border border-white/10 bg-white/[0.03] overflow-hidden">
      <div className="px-4 py-2 bg-white/[0.03] border-b text-xs font-medium uppercase tracking-wide text-gray-400">
        Approve the recommended work
      </div>
      <ul className="divide-y">
        {findings.map((f) => (
          <li key={f.quoteItemId} className="px-4 py-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="flex items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={selected.has(f.quoteItemId)}
                  onChange={() => toggle(f.quoteItemId)}
                  disabled={busy}
                  className="h-5 w-5"
                  style={{ accentColor: primaryColor }}
                />
                <span>
                  {f.label}
                  <span className={`ml-2 rounded px-1.5 py-0.5 text-xs font-semibold ${f.rag === "red" ? "bg-red-500/15 text-red-400" : "bg-amber-500/15 text-amber-300"}`}>
                    {f.rag === "red" ? "Urgent" : "Advisory"}
                  </span>
                </span>
              </span>
              <span className="shrink-0 text-sm tabular-nums">{formatGBP(f.price)}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="border-t bg-white/[0.03] px-4 py-3 text-sm">
        <div className="flex justify-between text-gray-400">
          <span>Subtotal</span>
          <span className="tabular-nums">{formatGBP(totals.sub)}</span>
        </div>
        <div className="flex justify-between text-gray-400">
          <span>VAT ({vatRate}%)</span>
          <span className="tabular-nums">{formatGBP(totals.vat)}</span>
        </div>
        <div className="flex justify-between font-bold mt-1">
          <span>Total if approved</span>
          <span className="tabular-nums">{formatGBP(totals.total)}</span>
        </div>
      </div>

      <div className="px-4 py-4 flex flex-col gap-3">
        {!declining ? (
          <>
            <AuthoriseFields
              work="the ticked work at the total shown"
              name={signedName}
              onName={setSignedName}
              ticked={authTicked}
              onTicked={setAuthTicked}
              disabled={busy}
            />
            {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
            <button
              type="button"
              onClick={submitApprove}
              disabled={busy}
              className="w-full rounded-lg px-4 py-3 text-sm font-semibold disabled:opacity-50"
              style={{ background: primaryColor, color: onBrandColor(primaryColor) }}
            >
              {busy ? "Sending…" : `Approve ${selected.size} of ${findings.length} item${findings.length === 1 ? "" : "s"} for ${formatGBP(totals.total)}`}
            </button>
            <button
              type="button"
              onClick={() => setDeclining(true)}
              disabled={busy}
              className="w-full rounded-lg border px-4 py-2.5 text-sm text-gray-300 hover:bg-white/10"
            >
              Decline all
            </button>
          </>
        ) : (
          <>
            <label htmlFor="decline-reason" className="text-sm font-medium">Why are you declining? (optional)</label>
            <textarea
              id="decline-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              className="w-full rounded-lg border px-3 py-2 text-base sm:text-sm"
              disabled={busy}
            />
            {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={submitDecline}
                disabled={busy}
                className="flex-1 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-black hover:bg-white/90 disabled:opacity-50"
              >
                {busy ? "Sending…" : "Confirm decline"}
              </button>
              <button
                type="button"
                onClick={() => setDeclining(false)}
                disabled={busy}
                className="rounded-lg border px-4 py-2.5 text-sm text-gray-300"
              >
                Back
              </button>
            </div>
          </>
        )}
        <p className="text-center text-xs text-gray-400">
          {expiresAt && (
            <>Respond by {new Date(expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}. </>
          )}
          Unticked items are recorded as declined. You can arrange them later
          {garagePhone ? (
            <>
              {" "}on <PhoneLink phone={garagePhone} className="whitespace-nowrap underline" />
            </>
          ) : null}
          .
        </p>
      </div>
    </section>
  );
}
