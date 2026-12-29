"use client";

import { useMemo, useState, useTransition } from "react";
import { lookupRegistration } from "@/app/book/lookup-actions";
import { BuyerAgreement } from "@/components/buyer-agreement";
import { SlotPicker } from "@/components/slot-picker";
import { useVisit, VisitFields, type VisitPlace } from "@/components/visit-fields";
import { requestBooking } from "./actions";
import { slotLabel } from "@/lib/business-hours";
import { onBrandColor } from "@/lib/brand-color";

type Vehicle = { id: string; registration: string; make: string | null; model: string | null };

type Service = {
  id: string;
  name: string;
  category: string;
  duration_minutes: number;
  price: number | null;
  /** An inspection of a car the customer wants to buy. */
  pre_purchase: boolean;
};

// Per-service plan coverage computed server-side (display-only). Absent service
// id ⇒ full walk-in price.
export type ServiceCoverage = {
  kind: "covered" | "discount";
  chargePence: number;
  label: string;
};

type Props = {
  vehicles: Vehicle[];
  // Branch picker drives the services list: each branch's active services keyed
  // by location id, plus the landing branch.
  locations: { id: string; name: string; address: string | null; inspectionPlace: VisitPlace }[];
  servicesByLocation: Record<string, Service[]>;
  defaultLocationId: string;
  defaultVehicleId: string;
  orgColor: string;
  paymentsEnabled: boolean;
  coverageByServiceId: Record<string, ServiceCoverage>;
};

function fmtGbp(n: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

export function BookingRequestForm({ vehicles, locations, servicesByLocation, defaultLocationId, defaultVehicleId, orgColor, paymentsEnabled, coverageByServiceId }: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [locationId, setLocationId] = useState<string>(defaultLocationId);
  const services = useMemo(
    () => servicesByLocation[locationId] ?? [],
    [servicesByLocation, locationId],
  );
  const [serviceId, setServiceId] = useState<string>(services[0]?.id ?? "");

  // Switching branch re-points the services list and resets the chosen service.
  function onBranchChange(next: string) {
    setLocationId(next);
    const list = servicesByLocation[next] ?? [];
    setServiceId(list[0]?.id ?? "");
    setAppointment(null);
  }

  const selectedService = useMemo(
    () => services.find((s) => s.id === serviceId) ?? null,
    [services, serviceId],
  );
  const forBuyer = selectedService?.pre_purchase ?? false;
  const [appointment, setAppointment] = useState<string | null>(null);
  const [buyersCarMot, setBuyersCarMot] = useState<string | null>(null);

  const [, startLookup] = useTransition();

  function checkMot(registration: string) {
    setBuyersCarMot(null);
    if (registration.trim() === "") return;
    startLookup(async () => {
      const car = await lookupRegistration(registration).catch(() => ({ found: false as const }));
      if (car.found) setBuyersCarMot(car.motExpiry);
    });
  }
  const coverage = serviceId ? coverageByServiceId[serviceId] : undefined;
  const walkInPence = selectedService?.price ? Math.round(selectedService.price * 100) : 0;
  // Coverage (covered → £0, discount → member price) wins over the walk-in price.
  const chargePence = coverage ? coverage.chargePence : walkInPence;
  const branch = locations.find((l) => l.id === locationId);
  const branchPlace = branch?.inspectionPlace ?? "garage";
  const visit = useVisit(locationId, forBuyer ? branchPlace : "garage");
  const totalPence = visit.feeUnknown ? 0 : chargePence + visit.feePence;
  const willPayNow = paymentsEnabled && visit.ready && totalPence > 0;

  const inputClass =
    "min-h-11 w-full rounded-xl border border-white/15 bg-[#0d1525] px-3 py-2.5 text-base text-white sm:text-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 transition-colors [&>option]:bg-[#0d1525] [&>option]:text-white";

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await requestBooking(formData).catch(() => ({
        error: "The connection dropped, so your booking may not have gone through. Check your dashboard before you try again.",
      }));
      if ("error" in result) {
        setError(result.error);
        // The fee may have changed since it was shown.
        if (visit.visit) visit.lookUp(String(formData.get("visitPostcode")));
      } else if ("paymentUrl" in result && result.paymentUrl) {
        window.location.href = result.paymentUrl;
      } else {
        setSuccess(true);
      }
    });
  }

  if (success) {
    return (
      <div className="rounded-2xl border border-green-500/30 bg-green-500/10 p-8 text-center">
        <h2 ref={(el) => el?.focus()} tabIndex={-1} className="text-lg font-semibold text-green-400 outline-none">Booking confirmed</h2>
        <p className="mt-2 text-sm text-gray-200">
          {selectedService?.name}, {appointment && slotLabel(appointment)}
          {!visit.visit && branch && <span className="block">{[branch.name, branch.address].filter(Boolean).join(", ")}</span>}
        </p>
        <p className="mt-2 text-sm text-gray-400">
          {visit.feeUnknown && "We'll be in touch to confirm the call-out fee. "}We&apos;ve emailed you the details.
        </p>
        <button
          type="button"
          onClick={() => (window.location.href = "/dashboard")}
          className="mt-6 rounded-xl px-4 py-2 text-sm font-medium border border-white/10 bg-white/5 text-white hover:bg-white/10 transition-colors"
        >
          Back to dashboard
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {locations.length > 1 ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="book-branch" className="text-xs font-semibold uppercase tracking-wider text-gray-400">Branch</label>
          <select
            id="book-branch"
            name="locationId"
            disabled={pending}
            value={locationId}
            onChange={(e) => onBranchChange(e.target.value)}
            className={inputClass}
          >
            {locations.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
          {branch?.address && <p className="text-sm text-gray-300">{branch.address}</p>}
        </div>
      ) : (
        <input type="hidden" name="locationId" value={locationId} />
      )}

      {!forBuyer && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="book-vehicle" className="text-xs font-semibold uppercase tracking-wider text-gray-400">Vehicle</label>
          <select id="book-vehicle" name="vehicleId" defaultValue={defaultVehicleId} disabled={pending} className={inputClass}>
            <option value="">— No specific vehicle —</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.registration}
                {v.make || v.model ? ` — ${[v.make, v.model].filter(Boolean).join(" ")}` : ""}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <label htmlFor="book-type" className="text-xs font-semibold uppercase tracking-wider text-gray-400">Appointment type</label>
        <select
          id="book-type"
          name="serviceId"
          required
          disabled={pending}
          value={serviceId}
          onChange={(e) => {
            setServiceId(e.target.value);
            // A free hour may not fit a longer service.
            setAppointment(null);
          }}
          className={inputClass}
        >
          {services.length > 0 ? (
            [...new Set(services.map((s) => s.category))].map((cat) => (
              <optgroup key={cat} label={cat === "mot" ? "MOT" : cat.charAt(0).toUpperCase() + cat.slice(1)}>
                {services
                  .filter((s) => s.category === cat)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.price ? ` — ${fmtGbp(s.price)}` : ""}
                    </option>
                  ))}
              </optgroup>
            ))
          ) : (
            <option value="">No services available</option>
          )}
        </select>
      </div>

      {forBuyer && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="buyers-car" className="text-xs font-semibold uppercase tracking-wider text-gray-400">
            Registration of the car you want to buy
          </label>
          <input
            id="buyers-car"
            name="registration"
            required
            maxLength={10}
            placeholder="AB12 CDE"
            onBlur={(e) => checkMot(e.target.value)}
            className={inputClass + " font-mono uppercase"}
          />
        </div>
      )}

      <VisitFields
        state={visit}
        disabled={pending}
        classes={{
          input: inputClass,
          label: "text-xs font-semibold uppercase tracking-wider text-gray-400",
          text: "text-sm text-gray-300",
          panel: "rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-sm text-gray-200",
        }}
      />

      <fieldset disabled={pending} className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-gray-400">Date &amp; time</legend>
        <SlotPicker
          key={`${locationId}-${serviceId}-${visit.visit}`}
          visit={visit.visit}
          locationId={locationId}
          durationMinutes={selectedService?.duration_minutes || 60}
          value={appointment}
          onChange={setAppointment}
          theme="dark"
          primaryColor={orgColor}
        />
        <input type="hidden" name="scheduledAt" value={appointment ?? ""} />
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="book-notes" className="text-xs font-semibold uppercase tracking-wider text-gray-400">Notes (optional)</label>
        <textarea
          id="book-notes"
          name="notes"
          rows={3}
          placeholder="Describe what you need or any concerns..."
          disabled={pending}
          className={inputClass + " resize-none"}
        />
      </div>

      {forBuyer && (
        <BuyerAgreement
          motExpiry={buyersCarMot}
          appointment={appointment ?? ""}
          visit={visit.visit}
          className="text-sm text-gray-300"
          warningClassName="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-amber-200"
        />
      )}

      {coverage?.kind === "covered" && selectedService && (
        <div className="rounded-xl border border-green-500/30 bg-green-500/10 px-3 py-2.5 text-sm">
          <p className="font-semibold text-green-400">{coverage.label}</p>
          <p className="mt-0.5 text-xs text-gray-400">
            {visit.feePence > 0
              ? "The inspection is covered by your plan. You only pay the call-out fee."
              : "No payment needed — this appointment is covered by your plan."}
          </p>
        </div>
      )}

      {willPayNow && selectedService && (
        <div
          className="rounded-xl border px-3 py-2.5 text-sm"
          style={{ borderColor: `${orgColor}55`, backgroundColor: `${orgColor}18` }}
        >
          <p className="font-semibold">
            Pay {fmtGbp(totalPence / 100)} now to confirm
          </p>
          {visit.feePence > 0 && (
            <p className="mt-0.5 text-xs text-gray-300">
              {selectedService.name} {fmtGbp(chargePence / 100)}, call-out fee {fmtGbp(visit.feePence / 100)}
            </p>
          )}
          {coverage?.kind === "discount" && walkInPence > chargePence && (
            <p className="mt-0.5 text-xs text-green-400">
              {coverage.label} — was {fmtGbp(walkInPence / 100)}
            </p>
          )}
          <p className="text-xs text-gray-400 mt-0.5">
            Secure card payment via Stripe. We hold your time for 30 minutes while you pay.
          </p>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}

      <button
        type="submit"
        disabled={pending || services.length === 0 || !visit.ready || !appointment}
        className="mt-2 min-h-11 rounded-xl py-3 text-sm font-semibold transition-all disabled:opacity-50"
        style={{ backgroundColor: orgColor, color: onBrandColor(orgColor) }}
      >
        {pending
          ? willPayNow
            ? "Redirecting to payment…"
            : "Booking…"
          : !appointment
          ? "Pick a time"
          : willPayNow
          ? `Pay ${fmtGbp(totalPence / 100)} — ${slotLabel(appointment)}`
          : `Confirm — ${slotLabel(appointment)}`}
      </button>
    </form>
  );
}
