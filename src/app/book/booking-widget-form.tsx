"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { AigSpinner } from "@/components/ui/aig-spinner";
import { SlotPicker } from "@/components/slot-picker";
import { submitWidgetBooking } from "./actions";
import { lookupRegistration, type RegLookupResult } from "./lookup-actions";
import { BuyerAgreement } from "@/components/buyer-agreement";
import { useVisit, VisitFields, type VisitPlace } from "@/components/visit-fields";
import { slotLabel } from "@/lib/business-hours";
import { PhoneLink } from "@/components/phone-link";
import { garageLabel } from "@/lib/garage-identity";
import { onBrandColor } from "@/lib/brand-color";

// Public booking widget as a 3-step flow (UX review §1h): the two decisions
// that matter — what service, when — each get a step, and step 3 only offers
// times that exist (SlotPicker + getAvailableSlots). The free datetime-local
// and its after-the-fact "we're closed then" scolding are gone; the server
// still re-validates as the race-condition guard.

type Service = {
  id: string;
  name: string;
  category: string;
  duration_minutes: number;
  price: number | null;
  /** An inspection of a car the customer wants to buy. */
  pre_purchase: boolean;
};

type Prefill = {
  customerId: string | null;
  fullName: string;
  email: string;
  phone: string;
} | null;

type Props = {
  orgColor: string;
  garageName: string;
  garagePhone: string | null;
  // Branch picker drives the services list: each branch's active services keyed
  // by location id, plus the landing branch.
  locations: { id: string; name: string; address: string | null; hours: string; inspectionPlace: VisitPlace }[];
  servicesByLocation: Record<string, Service[]>;
  defaultLocationId: string;
  privacyPolicyUrl?: string | null;
  prefill: Prefill;
  paymentsEnabled: boolean;
  fromQuoteSlug?: string | null;
  fromQuoteToken?: string | null;
  fromDeferredToken?: string | null;
  /** Tyre-care link (#596): attributes the booking to the recommendation. */
  fromTyreCareToken?: string | null;
  /** Deep-link prefill — the customer arrived knowing which car and service. */
  initialRegistration?: string | null;
  initialServiceId?: string | null;
};

const INPUT =
  "min-h-11 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-base text-white sm:text-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-offset-0 transition-colors disabled:opacity-50";

function fmtGbp(n: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

const dateLong = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

const STEPS = ["Car", "Service", "Time"] as const;
const BACK = "inline-flex min-h-11 items-center self-start text-sm text-gray-300 underline hover:text-white";

function Stepper({ current }: { current: number }) {
  return (
    <ol className="flex items-center gap-2" aria-label={`Step ${current + 1} of 3`}>
      {STEPS.map((label, i) => (
        <li key={label} aria-current={i === current ? "step" : undefined} className="flex items-center gap-2">
          {i > 0 && <span className="h-px w-5 bg-white/15 sm:w-8" aria-hidden />}
          <span
            className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold ${
              i < current
                ? "text-green-400"
                : i === current
                  ? "bg-white text-black"
                  : "text-gray-400"
            }`}
          >
            {i + 1} {label}
            {i < current ? " ✓" : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}

function StepHeading({ ref, children }: { ref: React.Ref<HTMLHeadingElement>; children: string }) {
  return (
    <h2 ref={ref} tabIndex={-1} className="scroll-mt-4 text-base font-semibold text-white outline-none">
      {children}
    </h2>
  );
}

export function BookingWidgetForm({
  orgColor,
  garageName,
  garagePhone,
  locations,
  servicesByLocation,
  defaultLocationId,
  privacyPolicyUrl,
  prefill,
  paymentsEnabled,
  fromQuoteSlug,
  fromQuoteToken,
  fromDeferredToken,
  fromTyreCareToken,
  initialRegistration,
  initialServiceId,
}: Props) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ paid: boolean } | null>(null);
  const [reached, setStep] = useState(0);
  const [locationId, setLocationId] = useState<string>(defaultLocationId);
  const services = useMemo(
    () => servicesByLocation[locationId] ?? [],
    [servicesByLocation, locationId],
  );
  const [serviceId, setServiceId] = useState<string>(initialServiceId ?? "");
  // Naive "YYYY-MM-DDTHH:mm" from the slot grid — same shape the action expects.
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);

  // Each step is one entry in the browser's history, so Back goes to the step before.
  // After a reload, Back can land on step 3 with nothing chosen.
  const step = reached === 2 && !serviceId ? 1 : reached;
  function goTo(next: number) {
    for (let s = step + 1; s <= next; s++) window.history.pushState({ step: s }, "");
    setStep(next);
  }
  useEffect(() => {
    const onBack = (e: PopStateEvent) => setStep(e.state?.step ?? 0);
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);
  // Take the keyboard and the screen to the start of the new step.
  const headings = useRef<(HTMLHeadingElement | null)[]>([]);
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current !== step) headings.current[step]?.focus();
    shown.current = step;
  }, [step]);

  // Switching branch re-points the services list and resets service + slot
  // (availability differs per branch).
  function onBranchChange(next: string) {
    setLocationId(next);
    setServiceId("");
    setScheduledAt(null);
  }

  // Reg-first lookup: type the plate → DVSA fills in the car + MOT due date.
  const [reg, setReg] = useState(initialRegistration ?? "");
  const [looking, startLookup] = useTransition();
  const [vehicle, setVehicle] = useState<Extract<RegLookupResult, { found: true }> | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  function runLookup() {
    const candidate = reg.trim();
    if (candidate.replace(/\s+/g, "").length < 2 || looking) return;
    setLookupError(null);
    setVehicle(null);
    startLookup(async () => {
      const result = await lookupRegistration(candidate).catch(() => ({ found: false as const, error: undefined }));
      if (result.found) {
        setVehicle(result);
      } else {
        setLookupError(result.error ?? "We couldn't look up your car just now. You can still book.");
      }
    });
  }

  const selectedService = useMemo(
    () => services.find((s) => s.id === serviceId) ?? null,
    [services, serviceId],
  );
  const forBuyer = selectedService?.pre_purchase ?? false;
  const hasReg = reg.replace(/\s+/g, "").length >= 2;
  const branch = locations.find((l) => l.id === locationId);
  const branchPlace = branch?.inspectionPlace ?? "garage";
  const visit = useVisit(locationId, forBuyer ? branchPlace : "garage");
  const total = visit.feeUnknown ? 0 : (selectedService?.price ?? 0) + visit.feePence / 100;
  const willPayNow = paymentsEnabled && visit.ready && total > 0;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!scheduledAt) return;
    setError(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await submitWidgetBooking(formData).catch(() => ({
        error: "The connection dropped, so your booking may not have gone through. Check your email for a confirmation before you try again.",
      }));
      if ("error" in result) {
        setError(result.error);
        // The fee may have changed since it was shown.
        if (visit.visit) visit.lookUp(String(formData.get("visitPostcode")));
      } else if ("paymentUrl" in result && result.paymentUrl) {
        // _top: on a garage's own website this form is in a frame, and Stripe refuses to open in one.
        window.open(result.paymentUrl, "_top");
      } else {
        setSuccess({ paid: false });
      }
    });
  }

  if (success) {
    return (
      <div className="flex flex-col items-center gap-4 py-10 text-center">
        <div
          className="flex h-14 w-14 items-center justify-center rounded-full text-2xl"
          style={{ backgroundColor: orgColor, color: onBrandColor(orgColor) }}
        >
          ✓
        </div>
        <h2 ref={(el) => el?.focus()} tabIndex={-1} className="text-xl font-bold text-white outline-none">Booking confirmed</h2>
        <p className="max-w-xs text-sm text-gray-200">
          {selectedService?.name}, {scheduledAt && slotLabel(scheduledAt)}
          {!visit.visit && branch && (
            <span className="block">
              {garageLabel({ orgName: garageName, locationName: branch.name })}
              {branch.address && <span className="block">{branch.address}</span>}
            </span>
          )}
        </p>
        <p className="text-sm text-gray-400 max-w-xs">
          We&apos;ve emailed you the details.{" "}
          {visit.feeUnknown
            ? "We'll be in touch to confirm the call-out fee."
            : visit.visit
              ? "We'll go to the car, so you don't need to be there."
              : "We look forward to seeing you!"}
        </p>
        {!prefill && (
          <a
            href="/register"
            target="_top"
            className="text-sm font-semibold underline"
          >
            Create an account to track this booking →
          </a>
        )}
      </div>
    );
  }

  // Only lock the contact block when the prefill is actually usable — a
  // signed-in user with no customer record (e.g. staff trying their own
  // widget) or a record missing its name must still get the fields, or the
  // submit fails "Name is required" with nothing visible to fill.
  const lockContact = !!prefill && prefill.fullName.trim() !== "" && prefill.email.trim() !== "";
  const vehicleDesc = vehicle
    ? [vehicle.colour, vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ") ||
      vehicle.registration
    : null;

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      {fromDeferredToken && <input type="hidden" name="fromDeferredToken" value={fromDeferredToken} />}
      {fromTyreCareToken && <input type="hidden" name="fromTyreCareToken" value={fromTyreCareToken} />}
      {fromQuoteSlug && fromQuoteToken && (
        <>
          <input type="hidden" name="fromQuoteSlug" value={fromQuoteSlug} />
          <input type="hidden" name="fromQuoteToken" value={fromQuoteToken} />
        </>
      )}
      <input type="hidden" name="locationId" value={locationId} />
      <input type="hidden" name="registration" value={reg} />
      <input type="hidden" name="serviceId" value={serviceId} />
      <input type="hidden" name="scheduledAt" value={scheduledAt ?? ""} />

      <Stepper current={step} />

      {/* Steps stay mounted (hidden) so their state survives navigation and
          the card height stays stable inside embedded iframes. */}
      <div className="min-h-[300px]">
        {/* ── Step 1 · Vehicle ─────────────────────────────────────────── */}
        <div className={step === 0 ? "flex flex-col gap-3" : "hidden"}>
          <StepHeading ref={(el) => { headings.current[0] = el; }}>Your car</StepHeading>
          {prefill ? (
            <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-gray-300">
              Booking as{" "}
              <span className="font-semibold text-white">{prefill.fullName || prefill.email}</span>
              {prefill.email && <span className="text-gray-400"> · {prefill.email}</span>}
            </div>
          ) : (
            <p className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-gray-300">
              Already a customer?{" "}
              <a href="/login?next=/book" target="_top" className="font-semibold underline">
                Sign in
              </a>{" "}
              to use your saved details.
            </p>
          )}

          {locations.length > 1 && (
            <div className="flex flex-col gap-1">
              <label htmlFor="booking-branch" className="text-xs font-semibold text-gray-300">Branch *</label>
              <select
                id="booking-branch"
                required
                disabled={pending}
                value={locationId}
                onChange={(e) => onBranchChange(e.target.value)}
                className={INPUT}
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              {branch?.address && <p className="text-xs text-gray-300">{branch.address}</p>}
              {branch && <p className="text-xs text-gray-400">Open {branch.hours}</p>}
            </div>
          )}

          {/* Reg first — least typing, instant "we know your car" trust signal */}
          <div className="flex flex-col gap-1">
            <label htmlFor="booking-reg" className="text-xs font-semibold text-gray-300">
              {forBuyer ? "Registration of the car you want inspected *" : "Vehicle registration (optional)"}
            </label>
            <div className="flex gap-2">
              <input
                id="booking-reg"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="AB12 CDE"
                value={reg}
                onChange={(e) => {
                  setReg(e.target.value.toUpperCase());
                  if (vehicle) setVehicle(null);
                  if (lookupError) setLookupError(null);
                }}
                onBlur={runLookup}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    runLookup();
                  }
                }}
                disabled={pending}
                className={INPUT + " font-mono uppercase"}
              />
              <button
                type="button"
                onClick={runLookup}
                disabled={pending || looking || reg.replace(/\s+/g, "").length < 2}
                className="min-h-11 shrink-0 rounded-lg border border-white/15 px-3 py-2 text-sm font-semibold text-gray-300 transition-colors hover:bg-white/10 disabled:opacity-50"
              >
                {looking ? <AigSpinner /> : "Find my car"}
              </button>
            </div>
            <div role="status">
            {vehicle && (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="whitespace-nowrap rounded-[3px] border border-[#c9a435] bg-[#f4d35e] px-2 py-0.5 font-mono text-xs font-bold tracking-[0.06em] text-[#0e1014]">
                  {vehicle.registration}
                </span>
                <span
                  className="rounded-lg border px-2.5 py-1 text-xs font-semibold text-white"
                  style={{ borderColor: `${orgColor}55`, backgroundColor: `${orgColor}18` }}
                >
                  {vehicleDesc} ✓ DVLA
                </span>
                {vehicle.motExpiry && (
                  <span className="text-xs text-gray-300">
                    {vehicle.motExpiry < new Date().toLocaleDateString("en-CA") ? "MOT ran out on" : "MOT due"} {dateLong(vehicle.motExpiry)}
                  </span>
                )}
              </div>
            )}
            {lookupError && <p role="alert" className="text-sm text-gray-300">{lookupError}</p>}
            </div>
            {!forBuyer && services.some((s) => s.pre_purchase) && (
              <p className="text-xs text-gray-400">Buying a car and want it checked first? Enter that car&apos;s registration.</p>
            )}
          </div>

          <button
            type="button"
            onClick={() => goTo(forBuyer && hasReg ? 2 : 1)}
            className="mt-1 min-h-11 rounded-lg py-2.5 text-sm font-semibold transition-opacity hover:opacity-90"
            style={{ backgroundColor: orgColor, color: onBrandColor(orgColor) }}
          >
            Continue →
          </button>
        </div>

        {/* ── Step 2 · Service ─────────────────────────────────────────── */}
        <div className={step === 1 ? "flex flex-col gap-2" : "hidden"}>
          <StepHeading ref={(el) => { headings.current[1] = el; }}>Choose a service</StepHeading>
          {services.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-400">
              No services can be booked online right now. Please call {garageName}
              {garagePhone && <> on <PhoneLink phone={garagePhone} className="font-semibold text-white underline" /></>}.
            </p>
          ) : (
            [...new Set(services.map((s) => s.category))].map((cat) => (
              <div key={cat} className="flex flex-col gap-1.5">
                <p className="mt-1 text-xs font-semibold text-gray-400">
                  {cat === "mot" ? "MOT" : cat.charAt(0).toUpperCase() + cat.slice(1)}
                </p>
                {services
                  .filter((s) => s.category === cat)
                  .map((s) => {
                    const active = s.id === serviceId;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setServiceId(s.id);
                          setScheduledAt(null);
                          // An inspection needs the car's registration first.
                          if (s.pre_purchase && !hasReg) window.history.back();
                          else goTo(2);
                        }}
                        aria-pressed={active}
                        className="flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors hover:bg-white/10"
                        style={
                          active
                            ? { borderColor: "currentColor", backgroundColor: `${orgColor}30` }
                            : { borderColor: "rgba(255,255,255,0.15)" }
                        }
                      >
                        <span className="font-medium text-white">
                          {s.name}
                          {s.pre_purchase && (
                            <span className="block text-xs font-normal text-gray-400">For a car you&apos;re thinking of buying</span>
                          )}
                        </span>
                        <span className="shrink-0 text-gray-300">
                          {s.price ? fmtGbp(s.price) : "Quote on arrival"}
                        </span>
                      </button>
                    );
                  })}
              </div>
            ))
          )}
          <button
            type="button"
            onClick={() => window.history.back()}
            className={BACK}
          >
            ← Back
          </button>
        </div>

        {/* ── Step 3 · Time (+ contact for signed-out visitors) ────────── */}
        <div className={step === 2 ? "flex flex-col gap-4" : "hidden"}>
          <StepHeading ref={(el) => { headings.current[2] = el; }}>Choose a time</StepHeading>
          {selectedService && (
            <div className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-sm">
              <p className="flex justify-between gap-3 font-semibold text-white">
                <span>{selectedService.name}</span>
                <span>{selectedService.price ? fmtGbp(selectedService.price) : "Quote on arrival"}</span>
              </p>
              {hasReg && (
                <p className="text-gray-300">
                  <span className="font-mono">{vehicle?.registration ?? reg.trim()}</span>
                  {vehicle && vehicleDesc !== vehicle.registration && `, ${vehicleDesc}`}
                </p>
              )}
              {!visit.visit && locations.length > 1 && branch && (
                <p className="text-gray-300">{[branch.name, branch.address].filter(Boolean).join(", ")}</p>
              )}
            </div>
          )}
          <VisitFields
            state={visit}
            disabled={pending}
            classes={{
              input: INPUT,
              label: "text-xs font-semibold text-gray-300",
              text: "text-xs text-gray-300",
              panel: "rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-gray-300",
            }}
          />

          {/* Mounting the picker only from step 3 avoids fetching availability
              for visitors who never get this far. */}
          {step === 2 && (
            <SlotPicker
              key={String(visit.visit)}
              visit={visit.visit}
              locationId={locationId}
              durationMinutes={selectedService?.duration_minutes || 60}
              value={scheduledAt}
              onChange={setScheduledAt}
              theme="dark"
              primaryColor={orgColor}
            />
          )}

          {!lockContact && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor="booking-name" className="text-xs font-semibold text-gray-300">Full name *</label>
                  <input
                    id="booking-name"
                    autoComplete="name"
                    name="fullName"
                    required
                    defaultValue={prefill?.fullName ?? ""}
                    placeholder="John Smith"
                    disabled={pending}
                    className={INPUT}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="booking-email" className="text-xs font-semibold text-gray-300">Email *</label>
                  <input
                    id="booking-email"
                    autoComplete="email"
                    name="email"
                    type="email"
                    required
                    defaultValue={prefill?.email ?? ""}
                    placeholder="john@example.com"
                    disabled={pending}
                    className={INPUT}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="booking-phone" className="text-xs font-semibold text-gray-300">Phone (optional)</label>
                <input
                  id="booking-phone"
                  autoComplete="tel"
                  name="phone"
                  type="tel"
                  defaultValue={prefill?.phone ?? ""}
                  placeholder="07700 900000"
                  disabled={pending}
                  className={INPUT}
                />
              </div>
            </>
          )}
          {lockContact && (
            <>
              <input type="hidden" name="fullName" value={prefill!.fullName} />
              <input type="hidden" name="email" value={prefill!.email} />
              <input type="hidden" name="phone" value={prefill!.phone} />
            </>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor="booking-notes" className="text-xs font-semibold text-gray-300">Notes (optional)</label>
            <textarea
              id="booking-notes"
              name="notes"
              rows={2}
              placeholder="Anything we should know? e.g. 'grinding noise from front brakes'"
              disabled={pending}
              className={INPUT + " resize-none"}
            />
          </div>

          {willPayNow && selectedService && (
            <div
              className="rounded-lg border px-3 py-2 text-sm"
              style={{ borderColor: `${orgColor}55`, backgroundColor: `${orgColor}18` }}
            >
              <p className="font-semibold">
                Pay {fmtGbp(total)} now to confirm
              </p>
              {visit.feePence > 0 && (
                <p className="mt-0.5 text-xs text-gray-300">
                  {selectedService.name} {fmtGbp(selectedService.price ?? 0)}, call-out fee {fmtGbp(visit.feePence / 100)}
                </p>
              )}
              <p className="text-xs text-gray-300 mt-0.5">
                Secure card payment via Stripe. We hold your time for 30 minutes while you pay.
              </p>
            </div>
          )}

          {forBuyer && (
            <BuyerAgreement
              motExpiry={vehicle?.motExpiry ?? null}
              visit={visit.visit}
              appointment={scheduledAt ?? new Date().toISOString()}
              className="text-xs text-gray-300"
              warningClassName="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-300"
            />
          )}

          {!prefill && (
            <label className="flex items-start gap-2 text-xs text-gray-300">
              <input
                type="checkbox"
                name="marketingConsent"
                className="mt-0.5 h-4 w-4 rounded border-white/15"
              />
              <span>
                Send me offers and news from {garageName}. You can opt out anytime — booking
                updates always arrive.
              </span>
            </label>
          )}

          <p className="text-xs text-gray-400">
            By submitting, you agree to our{" "}
            <a
              href={privacyPolicyUrl || "/privacy"}
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
            >
              privacy policy
            </a>
            .
          </p>

          {/* Server rejections (e.g. a slot taken in a race) land here, right
              by the grid, instead of a paragraph-long scolding. */}
          {error && <p role="alert" className="text-sm font-medium text-red-400">{error}</p>}

          {/* The CTA always repeats the choice — never a generic "Request
              appointment"; disabled until a slot is picked. */}
          <button
            type="submit"
            disabled={pending || !scheduledAt || !serviceId || (forBuyer && !hasReg) || !visit.ready}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: orgColor, color: onBrandColor(orgColor) }}
          >
            {pending && <AigSpinner />}
            {pending
              ? willPayNow
                ? "Redirecting to payment…"
                : "Booking…"
              : !scheduledAt
                ? "Pick a time above"
                : !visit.ready
                  ? "Enter where the car is above"
                : willPayNow
                  ? `Pay ${fmtGbp(total)} — ${slotLabel(scheduledAt)}`
                  : `Confirm — ${slotLabel(scheduledAt)}`}
          </button>

          <button
            type="button"
            onClick={() => window.history.back()}
            className={BACK}
          >
            ← Back
          </button>
        </div>
      </div>

      <p className="text-center text-xs text-gray-400">
        Powered by <span className="font-medium">AI Garage</span>
      </p>
    </form>
  );
}
