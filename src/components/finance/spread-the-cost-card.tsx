"use client";

import { useState, useTransition } from "react";
import type { FinanceAddressInput, StartFinanceResult } from "@/lib/finance";
import { onBrandColor } from "@/lib/brand-color";
import { trySave } from "@/lib/try-save";

// "Spread the cost" card — Bumper PayLater. Used on the token-gated quote page
// and the auth-gated portal invoice page; the only difference is which server
// action raises the application, so the caller binds it and passes it in as
// `start`. The customer enters the address Bumper needs for its soft credit
// check (we don't keep addresses on file and don't persist them), then gets
// sent to Bumper's hosted checkout.

const INPUT_CLASS =
  "w-full rounded-md border border-white/15 bg-white/5 px-3 py-2 text-base sm:text-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-offset-0";

type Props = {
  start: (address: FinanceAddressInput) => Promise<StartFinanceResult>;
  primaryColor: string;
  totalFormatted: string;
};

export function SpreadTheCostCard({ start, primaryColor, totalFormatted }: Props) {
  const [open, setOpen] = useState(false);
  const [buildingNumber, setBuildingNumber] = useState("");
  const [street, setStreet] = useState("");
  const [town, setTown] = useState("");
  const [postcode, setPostcode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleStart() {
    setError(null);
    if (!buildingNumber.trim() || !town.trim() || !postcode.trim()) {
      setError("House number, town, and postcode are needed for the finance check.");
      return;
    }
    startTransition(async () => {
      const result = await trySave(() => start({ buildingNumber, street, town, postcode }));
      if ("error" in result) setError(result.error);
      else window.location.href = result.redirectUrl;
    });
  }

  return (
    <section className="dark rounded-lg border border-white/10 bg-white/[0.03] text-white overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-4 py-3 flex items-center justify-between text-left"
      >
        <span>
          <span className="block text-sm font-semibold">Spread the cost</span>
          <span className="block text-xs text-gray-400">
            Pay {totalFormatted} in interest-free monthly instalments with Bumper. A soft credit
            check, which doesn&apos;t affect your credit score.
          </span>
        </span>
        <span aria-hidden className="text-gray-400 text-sm">{open ? "−" : "+"}</span>
      </button>

      {open && (
        <div className="border-t px-4 py-4 flex flex-col gap-3">
          <p className="text-xs text-gray-400">
            Bumper needs your address to run a soft eligibility check. We don&apos;t store it.
            It goes straight to Bumper.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-gray-300">
              House number / name
              <input
                className={`${INPUT_CLASS} mt-1`}
                value={buildingNumber}
                onChange={(e) => setBuildingNumber(e.target.value)}
                autoComplete="address-line1"
                disabled={pending}
              />
            </label>
            <label className="text-xs text-gray-300">
              Street
              <input
                className={`${INPUT_CLASS} mt-1`}
                value={street}
                onChange={(e) => setStreet(e.target.value)}
                autoComplete="address-line2"
                disabled={pending}
              />
            </label>
            <label className="text-xs text-gray-300">
              Town / city
              <input
                className={`${INPUT_CLASS} mt-1`}
                value={town}
                onChange={(e) => setTown(e.target.value)}
                autoComplete="address-level2"
                disabled={pending}
              />
            </label>
            <label className="text-xs text-gray-300">
              Postcode
              <input
                className={`${INPUT_CLASS} mt-1`}
                value={postcode}
                onChange={(e) => setPostcode(e.target.value)}
                autoComplete="postal-code"
                disabled={pending}
              />
            </label>
          </div>

          {error && <p role="alert" className="text-sm text-red-400">{error}</p>}

          <button
            type="button"
            onClick={handleStart}
            disabled={pending}
            className="w-full rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
            style={{ backgroundColor: primaryColor, color: onBrandColor(primaryColor) }}
          >
            {pending ? "Starting…" : "Check eligibility with Bumper"}
          </button>
          <p className="text-xs text-gray-400 text-center">
            Finance is provided by Bumper International Ltd, authorised and regulated by the FCA.
            Subject to status; terms apply.
          </p>
        </div>
      )}
    </section>
  );
}
