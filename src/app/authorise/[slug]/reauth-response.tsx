"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { AuthoriseFields, authoriseError } from "@/components/authorise-fields";
import { PhoneLink } from "@/components/phone-link";
import { respondToReauth } from "./actions";
import { onBrandColor } from "@/lib/brand-color";
import { trySave } from "@/lib/try-save";

// Customer-facing approve/decline for a re-authorisation request (#503 PR 4).

function formatGBP(n: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

export function ReauthResponse({
  slug,
  token,
  primaryColor,
  total,
  garagePhone,
}: {
  slug: string;
  token: string;
  primaryColor: string;
  total: number;
  garagePhone: string | null;
}) {
  const [signedName, setSignedName] = useState("");
  const [ticked, setTicked] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"approved" | "declined" | null>(null);

  if (done) {
    return (
      <section role="status" className="rounded-lg border border-white/10 bg-white/[0.03] p-6 text-center">
        {done === "approved" && <Check className="mx-auto mb-2 h-10 w-10 text-green-400" aria-hidden />}
        <h2 className="text-lg font-semibold">
          {done === "approved" ? "Thank you, the work is approved" : "You declined the extra work"}
        </h2>
        <p className="mt-1 text-sm text-gray-300">
          {done === "approved"
            ? "The garage has been notified and will continue with the work."
            : "The garage has been notified and won't carry out the extra work. They may call to talk options through."}
        </p>
      </section>
    );
  }

  async function submit(approve: boolean) {
    const missing = approve && authoriseError(signedName, ticked);
    if (missing) return setError(missing);
    setBusy(true);
    setError(null);
    const res = await trySave(() => respondToReauth(
      slug,
      token,
      approve ? { approve: true, signedName: signedName.trim() } : { approve: false, reason: reason.trim() || null },
    ));
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setDone(res.approved ? "approved" : "declined");
  }

  return (
    <section className="rounded-lg border border-white/10 bg-white/[0.03] p-4 flex flex-col gap-3">
      {!declining ? (
        <>
          <AuthoriseFields
            work="the work at the updated total shown"
            name={signedName}
            onName={setSignedName}
            ticked={ticked}
            onTicked={setTicked}
            disabled={busy}
          />
          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
          <button
            type="button"
            onClick={() => submit(true)}
            disabled={busy}
            className="w-full rounded-lg px-4 py-3 text-sm font-semibold disabled:opacity-50"
            style={{ background: primaryColor, color: onBrandColor(primaryColor) }}
          >
            {busy ? "Sending…" : `Approve new total of ${formatGBP(total)}`}
          </button>
          <button
            type="button"
            onClick={() => setDeclining(true)}
            disabled={busy}
            className="w-full rounded-lg border px-4 py-2.5 text-sm text-gray-300 hover:bg-white/10"
          >
            Decline the extra work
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
              onClick={() => submit(false)}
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
        Questions first? Call the garage
        {garagePhone ? (
          <>
            {" "}on <PhoneLink phone={garagePhone} className="whitespace-nowrap underline" />
          </>
        ) : null}
        . Nothing extra happens until you decide.
      </p>
    </section>
  );
}
