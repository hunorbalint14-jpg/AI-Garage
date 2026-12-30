"use client";

import { useState, useTransition } from "react";
import { Search } from "lucide-react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import Link from "next/link";
import { runCustomerDiagnostic } from "./diagnostic-actions";
import type { DiagnosisResult } from "@/lib/ai-diagnostic";
import { onBrandColor } from "@/lib/brand-color";
import { PhoneLink } from "@/components/phone-link";
import { trySave } from "@/lib/try-save";

type Vehicle = { id: string; registration: string; make: string | null; model: string | null };

type Props = {
  vehicles: Vehicle[];
  orgColor: string;
  garageName: string;
  garagePhone: string | null;
};

const URGENCY_STYLE = {
  urgent: "bg-red-500/20 text-red-200 border-red-500/30",
  soon: "bg-amber-500/20 text-amber-400 border-amber-500/30",
  monitor: "bg-green-500/20 text-green-400 border-green-500/30",
};

const URGENCY_LABEL = {
  urgent: "Urgent: do not drive",
  soon: "Soon: book within 2 weeks",
  monitor: "Not urgent: mention it at your next service",
};

const PROB_STYLE = {
  likely: "text-white font-semibold",
  possible: "text-gray-300",
  unlikely: "text-gray-400",
};

export function DiagnosticPanel({ vehicles, orgColor, garageName, garagePhone }: Props) {
  const [symptom, setSymptom] = useState("");
  const [vehicleId, setVehicleId] = useState(vehicles[0]?.id ?? "");
  const [result, setResult] = useState<DiagnosisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleDiagnose() {
    setResult(null);
    if (!symptom.trim()) return setError("Tell us what the car is doing first.");
    setError(null);
    const vehicle = vehicles.find((v) => v.id === vehicleId);
    const vehicleDesc = vehicle ? `${[vehicle.make, vehicle.model, vehicle.registration].filter(Boolean).join(" ")}` : undefined;
    startTransition(async () => {
      const res = await trySave(() => runCustomerDiagnostic(symptom.trim(), vehicleDesc));
      if ("error" in res) setError(res.error);
      else setResult(res);
    });
  }

  // The id in the link comes from the customer's own vehicle list, never
  // straight from the picker's DOM value, and is URL-encoded (CodeQL alert #53).
  const selectedVehicle = vehicles.find((v) => v.id === vehicleId);
  const bookingUrl = selectedVehicle
    ? `/dashboard/book?${new URLSearchParams({ vehicle: selectedVehicle.id })}`
    : "/dashboard/book";

  return (
    <section>
      <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-gray-400 flex items-center gap-2">
        <Search className="h-4 w-4" /> Diagnose a problem
      </h2>

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur-sm flex flex-col gap-4">
        {vehicles.length > 1 && (
          <label className="flex flex-col gap-1.5 text-sm font-medium text-gray-300">
          Which car?
          <select
            value={vehicleId}
            onChange={(e) => setVehicleId(e.target.value)}
            disabled={pending}
            className="w-full rounded-xl border border-white/15 bg-[#0d1525] px-3 py-2 text-base text-white focus:border-white/30 sm:text-sm disabled:opacity-50 [&>option]:bg-[#0d1525] [&>option]:text-white"
          >
            <option value="">No specific car</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {[v.registration, v.make, v.model].filter(Boolean).join(" ")}
              </option>
            ))}
          </select>
          </label>
        )}

        <label className="flex flex-col gap-1.5 text-sm font-medium text-gray-300">
        What is the car doing?
        <textarea
          className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-base font-normal text-white placeholder:text-gray-400 focus:border-white/30 sm:text-sm resize-none disabled:opacity-50"
          rows={3}
          placeholder="For example: a grinding noise when braking at low speed"
          value={symptom}
          onChange={(e) => setSymptom(e.target.value)}
          disabled={pending}
          aria-describedby="diagnostic-note"
        />
        </label>

        <button
          type="button"
          onClick={handleDiagnose}
          disabled={pending}
          className="inline-flex items-center justify-center gap-2 self-start rounded-xl px-4 py-2.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
          style={{ backgroundColor: orgColor, color: onBrandColor(orgColor) }}
        >
          {pending && <AigSpinner />}
          Get AI diagnosis
        </button>

        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}

        <p id="diagnostic-note" className="text-xs text-gray-400">
          This is a guess by AI from your description, not an inspection. Prices and causes can be wrong.
        </p>

        <div role="status">
        {result && (
          <div className="flex flex-col gap-4 border-t border-white/10 pt-4">
            {/* Urgency */}
            <div className={`rounded-xl border px-4 py-3 ${URGENCY_STYLE[result.urgency]}`}>
              <p className="text-sm font-semibold">{URGENCY_LABEL[result.urgency]}</p>
              <p className="mt-1 text-sm">{result.urgencyNote}</p>
              {result.urgency === "urgent" && garagePhone && (
                <p className="mt-2 text-sm font-semibold">
                  Call {garageName} on <PhoneLink phone={garagePhone} className="whitespace-nowrap underline" />.
                </p>
              )}
            </div>

            {/* Likely causes */}
            <div>
              <p className="text-xs text-gray-400 uppercase tracking-wider mb-2">Possible causes</p>
              <ul className="flex flex-col gap-1.5">
                {result.likelyCauses.map((c, i) => (
                  <li key={i} className="flex items-start gap-2 text-sm">
                    <span className={PROB_STYLE[c.probability]}>{c.cause}</span>
                    <span className="ml-auto shrink-0 text-xs capitalize leading-5 text-gray-400">{c.probability}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Cost + action */}
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-gray-400 mb-1">Estimated cost</p>
                <p className="font-semibold text-white">{result.estimatedCost}</p>
              </div>
              <div className="rounded-xl bg-white/5 p-3">
                <p className="text-xs text-gray-400 mb-1">Recommended</p>
                <p className="text-gray-300 text-xs leading-relaxed">{result.recommendedAction}</p>
              </div>
            </div>

            {/* Book CTA */}
            <Link
              href={bookingUrl}
              className="flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold transition-opacity hover:opacity-90"
              style={{ backgroundColor: orgColor, color: onBrandColor(orgColor) }}
            >
              Book an appointment →
            </Link>
          </div>
        )}
        </div>
      </div>
    </section>
  );
}
