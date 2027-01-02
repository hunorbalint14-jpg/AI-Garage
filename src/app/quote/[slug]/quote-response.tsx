"use client";

import { useMemo, useState, useTransition } from "react";
import { Spinner } from "@/components/ui/spinner";
import { Check, X, Calendar } from "lucide-react";
import { approveQuote, declineQuote, declineAndRebook } from "./actions";
import { useConfirm } from "@/components/confirm-provider";
import { depositPctForTotal } from "@/lib/deposit-policy";
import { AuthoriseFields, authoriseError } from "@/components/authorise-fields";
import { computeTotals, DEFAULT_VAT_RATE, findingNote, noVatLabel } from "@/lib/quote-service-shared";
import { onBrandColor } from "@/lib/brand-color";
import { trySave } from "@/lib/try-save";

type QuoteItem = {
  no_vat?: boolean;
  id: string;
  description: string;
  type: string;
  quantity: number;
  unit_price: number;
  finding?: { customer_summary: string | null } | null;
};

type Stage = "idle" | "decline-form" | "submitting" | "approved" | "declined" | "rebooked" | "error";

function formatGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

export function QuoteResponse({
  slug,
  token,
  primaryColor,
  items,
  depositPct: orgDepositPct,
  depositMinTotal = null,
  vatRate = DEFAULT_VAT_RATE,
  beforeWork,
}: {
  slug: string;
  token: string;
  primaryColor: string;
  items: QuoteItem[];
  depositPct: number;
  /** Smallest approved total (£ inc VAT) that takes a deposit; null = every quote. */
  depositMinTotal?: number | null;
  /** The quote row's vat_rate (percent) — keeps the partial-approval preview on the same rate the server will charge. */
  vatRate?: number;
  /** The quote came before any work, so there is no job to carry on with. */
  beforeWork: boolean;
}) {
  const [stage, setStage] = useState<Stage>("idle");
  const confirm = useConfirm();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Work-authorisation artefact (#503): typed name + explicit tick, both
  // required to approve. Recorded server-side with a terms snapshot + IP.
  const [signedName, setSignedName] = useState("");
  const [authTicked, setAuthTicked] = useState(false);

  // All items selected by default — partial approval is opt-out, not opt-in.
  const [selectedIds, setSelectedIds] = useState<string[]>(() => items.map((it) => it.id));

  const { subtotal, vat, total: selectedTotal } = useMemo(() => {
    const set = new Set(selectedIds);
    return computeTotals(items.filter((it) => set.has(it.id)), vatRate);
  }, [items, selectedIds, vatRate]);
  // Unticking items can take the total under the garage's minimum, so work it out from what's ticked.
  const depositPct = depositPctForTotal(orgDepositPct, depositMinTotal, selectedTotal);
  const depositAmount = depositPct > 0 ? Math.round(selectedTotal * (depositPct / 100) * 100) / 100 : 0;

  const allSelected = selectedIds.length === items.length;
  const noneSelected = selectedIds.length === 0;

  function toggleItem(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleApprove() {
    if (noneSelected) {
      setError("Tick at least one item to approve.");
      return;
    }
    const missing = authoriseError(signedName, authTicked);
    if (missing) {
      setError(missing);
      return;
    }
    const partial = !allSelected;
    const ok = await confirm({
      title: partial ? "Approve the ticked items?" : "Approve this quote?",
      description:
        depositPct > 0
          ? `A ${depositPct}% deposit (${formatGBP(depositAmount)}) is payable now. We'll take you to the payment page.`
          : beforeWork
            ? "The garage will get in touch to arrange a time. You pay when the work is done."
            : "The work will be added to your job and invoiced when complete.",
      confirmLabel: partial ? "Approve items" : "Approve quote",
    });
    if (!ok) return;

    setError(null);
    setStage("submitting");
    // Pass [] when all items are selected so the server treats it as "approve all"
    // — keeps the metadata cleaner and avoids transmitting a giant ID list.
    const ids = allSelected ? [] : selectedIds;
    startTransition(async () => {
      const result = await trySave(() => approveQuote(slug, token, ids, { signedName: signedName.trim() }));
      if ("error" in result) {
        setError(result.error);
        setStage("error");
        return;
      }
      if (result.depositUrl) {
        window.location.href = result.depositUrl;
        return;
      }
      setStage("approved");
    });
  }

  function handleDeclineSubmit() {
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => declineQuote(slug, token, reason.trim() || null));
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setStage("declined");
    });
  }

  async function handleRebook() {
    const ok = await confirm({
      title: beforeWork ? "Book a time for this work?" : "Book this work separately?",
      description: beforeWork
        ? "You'll be taken to the booking page to pick a time that suits you."
        : "We'll take you to the booking page to pick a time that suits you.",
      confirmLabel: beforeWork ? "Pick a time" : "Book separately",
    });
    if (!ok) return;
    setError(null);
    setStage("submitting");
    startTransition(async () => {
      const result = await trySave(() => declineAndRebook(slug, token));
      if ("error" in result) {
        setError(result.error);
        setStage("error");
        return;
      }
      window.location.href = result.rebookUrl;
    });
  }

  if (stage === "approved") {
    return (
      <section role="status" className="rounded-lg border bg-green-500/10 p-6 text-center">
        <Check className="h-10 w-10 mx-auto text-green-400 mb-2" />
        <h2 className="text-lg font-semibold">Quote approved</h2>
        <p className="text-sm text-gray-300 mt-1">
          {beforeWork
            ? "Thank you. We’ll get in touch to arrange a time for the work. You pay when it’s done."
            : "We’ll continue with the work and let you know when it’s ready. Payment will be requested when the job is complete."}
        </p>
      </section>
    );
  }

  if (stage === "declined") {
    return (
      <section role="status" className="rounded-lg border bg-white/5 p-6 text-center">
        <X className="h-10 w-10 mx-auto text-gray-300 mb-2" />
        <h2 className="text-lg font-semibold">Quote declined</h2>
        <p className="text-sm text-gray-300 mt-1">
          {beforeWork
            ? "Thanks for letting us know. Get in touch if you change your mind."
            : "Thanks for letting us know. We won’t do the extra work — your job will be completed as originally booked."}
        </p>
      </section>
    );
  }

  if (stage === "rebooked") {
    return (
      <section className="rounded-lg border bg-blue-500/10 p-6 text-center">
        <Calendar className="h-10 w-10 mx-auto text-blue-400 mb-2" />
        <h2 className="text-lg font-semibold">Redirecting to booking…</h2>
      </section>
    );
  }

  if (stage === "decline-form") {
    return (
      <section className="rounded-lg border border-white/10 bg-white/[0.03] p-4 flex flex-col gap-3">
        <label htmlFor="decline-reason" className="text-sm font-medium">Why are you declining? (optional)</label>
        <textarea
          id="decline-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Too expensive right now, or I want a second opinion."
          rows={3}
          disabled={pending}
          className="w-full rounded-md border px-3 py-2 text-base placeholder:text-gray-400 sm:text-sm"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleDeclineSubmit}
            disabled={pending}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-md bg-white text-black px-4 py-3 text-sm font-medium hover:bg-white/90 disabled:opacity-50"
          >
            {pending && <Spinner />}
            Confirm decline
          </button>
          <button
            type="button"
            onClick={() => setStage("idle")}
            disabled={pending}
            className="rounded-md border px-4 py-3 text-sm font-medium disabled:opacity-50"
          >
            Back
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      {/* Per-item checkboxes — only render when there are 2+ items (single-item
          quotes don't benefit from partial-approval UI). */}
      {items.length > 1 && (
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
          <div className="text-xs font-medium text-gray-300 mb-2 flex items-center justify-between">
            <span>Tick the items you want to approve</span>
            <button
              type="button"
              onClick={() => setSelectedIds(allSelected ? [] : items.map((it) => it.id))}
              className="py-1 text-sm underline text-gray-300"
            >
              {allSelected ? "Untick all" : "Tick all"}
            </button>
          </div>
          <ul className="divide-y">
            {items.map((it) => {
              const checked = selectedIds.includes(it.id);
              return (
                <li key={it.id}>
                  <label className="flex gap-3 py-2.5 items-start cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(it.id)}
                      className="mt-0.5 h-5 w-5 shrink-0"
                    />
                    <div className="flex-1 text-sm">
                      <div className={checked ? "" : "line-through text-gray-400"}>{it.description}{noVatLabel(it)}</div>
                      {findingNote(it) && <p className="mt-0.5 whitespace-pre-wrap text-gray-300">{findingNote(it)}</p>}
                      <div className="text-xs text-gray-400 capitalize">
                        {it.type} · {it.quantity} × {formatGBP(it.unit_price)}
                      </div>
                    </div>
                    <div className={`text-sm tabular-nums ${checked ? "" : "line-through text-gray-400"}`}>
                      {formatGBP(it.quantity * it.unit_price)}
                    </div>
                  </label>
                </li>
              );
            })}
          </ul>
          <dl className="mt-3 pt-3 border-t text-sm grid grid-cols-[1fr_auto] gap-y-1 tabular-nums">
            {vat > 0 && (
              <>
                <dt className="text-gray-400">Subtotal</dt>
                <dd className="text-right">{formatGBP(subtotal)}</dd>
                <dt className="text-gray-400">VAT ({vatRate}%)</dt>
                <dd className="text-right">{formatGBP(vat)}</dd>
              </>
            )}
            <dt className="font-semibold">{allSelected ? "Total" : "Total for ticked items"}</dt>
            <dd className="text-right font-semibold">{formatGBP(selectedTotal)}</dd>
          </dl>
        </div>
      )}

      <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3 flex flex-col gap-2.5">
        <AuthoriseFields
          work="this work at the total shown"
          name={signedName}
          onName={setSignedName}
          ticked={authTicked}
          onTicked={setAuthTicked}
          disabled={pending}
        />
      </div>

      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}

      <button
        type="button"
        onClick={handleApprove}
        disabled={pending}
        className="w-full rounded-md px-4 py-4 text-base font-semibold disabled:opacity-50"
        style={{ background: primaryColor, color: onBrandColor(primaryColor) }}
      >
        {pending && stage === "submitting"
          ? "Sending…"
          : depositPct > 0
            ? `Approve and pay ${depositPct}% deposit (${formatGBP(depositAmount)})`
            : items.length > 1 && !allSelected
              ? `Approve ${selectedIds.length} item${selectedIds.length === 1 ? "" : "s"}`
              : beforeWork
                ? "Approve quote"
                : "Approve and continue work"}
      </button>

      <button
        type="button"
        onClick={handleRebook}
        disabled={pending}
        className="w-full rounded-md border border-white/10 bg-white/[0.03] px-4 py-3 text-sm font-medium text-gray-300 disabled:opacity-50 flex items-center justify-center gap-2"
      >
        <Calendar className="h-4 w-4" /> {beforeWork ? "Book a time online instead" : "Skip for now and book a separate visit"}
      </button>

      <button
        type="button"
        onClick={() => setStage("decline-form")}
        disabled={pending}
        className="w-full rounded-md border border-white/10 bg-white/[0.03] px-4 py-3 text-sm font-medium text-gray-300 disabled:opacity-50"
      >
        {beforeWork ? "Decline this quote" : "Decline the extra work"}
      </button>
    </section>
  );
}
