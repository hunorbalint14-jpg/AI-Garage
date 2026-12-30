"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { CreditCard, TriangleAlert } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { createBooking } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CustomerVehiclePicker } from "@/components/staff/customer-vehicle-picker";
import type { PickerCustomer } from "@/app/staff/customer-picker-actions";
import { dvlaLookup } from "@/app/staff/customers/actions";
import type { VisitSettings } from "@/lib/visits";
import { StaffVisitFields } from "./visit-fields";
import { SlotPicker } from "@/components/slot-picker";
import { trySave } from "@/lib/try-save";

type Service = { id: string; name: string; category: string; duration_minutes: number; price: number | null; pre_purchase: boolean };
type Bay = { id: string; name: string; description: string | null };

const FALLBACK_TYPES: { value: string; label: string; duration: number }[] = [
  { value: "mot", label: "MOT", duration: 60 },
  { value: "service", label: "Service", duration: 90 },
  { value: "repair", label: "Repair", duration: 120 },
  { value: "diagnostic", label: "Diagnostic", duration: 60 },
  { value: "other", label: "Other", duration: 60 },
];

function fmt(n: number | null) {
  if (n === null) return "";
  return ` — £${n.toFixed(2)}`;
}

// Default value for the datetime-local input. With a `?date=YYYY-MM-DD` param
// (e.g. from the calendar day panel) use that day at 09:00; otherwise tomorrow
// at 09:00.
function defaultDateTime(dateParam?: string | null): string {
  const d = new Date();
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateParam ?? "");
  if (ymd) {
    d.setFullYear(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
  } else {
    d.setDate(d.getDate() + 1);
  }
  d.setHours(9, 0, 0, 0);
  const tzOffset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tzOffset).toISOString().slice(0, 16);
}

export function BookingForm({
  services,
  bays,
  initialCustomer,
  defaultVehicleId,
  activeLocationId,
  activeLocationName,
  locationNamesById,
  inspectionPlace,
  cancelHref,
}: {
  services: Service[];
  bays: Bay[];
  initialCustomer: PickerCustomer | null;
  defaultVehicleId: string | null;
  activeLocationId: string;
  activeLocationName: string;
  locationNamesById: Record<string, string>;
  /** Where this branch does pre-purchase inspections. */
  inspectionPlace: VisitSettings["place"];
  cancelHref: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Closed or full then, says the server; while set, submitting again confirms
  // through. Cleared when the time or length changes so the server re-checks.
  const [timeWarning, setTimeWarning] = useState<string | null>(null);
  const [creditWarning, setCreditWarning] = useState<string | null>(null);
  const [scheduledAt, setScheduledAt] = useState(() => defaultDateTime(searchParams.get("date")));

  const [customer, setCustomer] = useState<PickerCustomer | null>(initialCustomer);
  const customerId = customer?.id ?? "";
  // Warn when the selected customer's home branch isn't the branch they're being
  // booked into — their reminders/MOT cron run from the home branch, and the
  // confirmation they'll receive names this (different) branch.
  const homeLocationId = customer?.preferredLocationId ?? null;
  const bookingElsewhere = !!homeLocationId && homeLocationId !== activeLocationId;
  const homeLocationName = homeLocationId ? locationNamesById[homeLocationId] ?? null : null;
  const firstService = services[0];
  const [type, setType] = useState(firstService?.name ?? "service");
  const [duration, setDuration] = useState<number | "">(firstService?.duration_minutes ?? 90);

  // The Type <select> carries the service name; the booking also needs the
  // service id so startBooking can seed it as the first job line item (#2).
  const selectedService = services.find((s) => s.name === type);
  const selectedServiceId = selectedService?.id ?? "";
  // A buyer's inspection: the car isn't one of the customer's vehicles.
  const forBuyer = selectedService?.pre_purchase ?? false;
  const [visitChosen, setVisitChosen] = useState(inspectionPlace === "seller");
  const visit = forBuyer && inspectionPlace !== "garage" && visitChosen;
  const slotMinutes = Math.min(480, Math.max(15, duration || 60));
  const [carFound, setCarFound] = useState<string | null>(null);

  // Shows which car the plate belongs to, so a typo is caught before the visit.
  async function describeCar(registration: string) {
    setCarFound(null);
    if (!registration.trim()) return;
    const res = await trySave(() => dvlaLookup(registration));
    setCarFound(
      "error" in res
        ? "We couldn't find that registration. Check it, or carry on if you're sure."
        : [res.vehicle.year, res.vehicle.make, res.vehicle.model].filter(Boolean).join(" "),
    );
  }

  function pickTime(at: string) {
    setScheduledAt(at);
    setTimeWarning(null);
  }

  function handleTypeChange(t: string) {
    setType(t);
    setTimeWarning(null);
    const svc = services.find((s) => s.name === t);
    if (svc) {
      setDuration(svc.duration_minutes);
    } else {
      const fallback = FALLBACK_TYPES.find((f) => f.value === t);
      if (fallback) setDuration(fallback.duration);
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const formData = new FormData(e.currentTarget);
    if (timeWarning) formData.set("confirmTime", "1");
    if (creditWarning) formData.set("confirmCredit", "1");
    startTransition(async () => {
      const result = await trySave(() => createBooking(formData));
      if ("error" in result) {
        setError(result.error);
      } else if ("creditWarning" in result) {
        setCreditWarning(result.creditWarning);
      } else if ("timeWarning" in result) {
        setTimeWarning(result.timeWarning);
      } else {
        router.push(`/staff/bookings/${result.bookingId}`);
      }
    });
  }

  const inputClass = "w-full rounded-md border border-black/20 dark:border-white/25 bg-background text-foreground px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

  return (
    <form onSubmit={handleSubmit} className="rounded-lg border p-6 flex flex-col gap-4 max-w-2xl">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <CustomerVehiclePicker
          initialCustomer={initialCustomer}
          initialVehicleId={defaultVehicleId}
          disabled={pending}
          onCustomerChange={(c) => setCustomer(c)}
          hideVehicle={forBuyer}
          branchId={activeLocationId}
        />
        {forBuyer && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="buyersCarRegistration">Registration of the car they want to buy</Label>
            <Input
              id="buyersCarRegistration"
              name="buyersCarRegistration"
              required
              autoComplete="off"
              className="uppercase"
              disabled={pending}
              onBlur={(e) => void describeCar(e.target.value)}
              aria-describedby="buyers-car-found"
            />
            <p id="buyers-car-found" aria-live="polite" className="text-xs text-muted-foreground">
              {carFound ?? "It won't be added to their vehicles or reminders."}
            </p>
          </div>
        )}
      </div>

      {bookingElsewhere && (
        <div className="flex items-start gap-2 rounded-md border border-ws-amber-border bg-ws-amber-bg px-3 py-2 text-sm text-ws-amber dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            {customer?.full_name ?? "This customer"}&apos;s home branch is{" "}
            <span className="font-medium">{homeLocationName ?? "another branch"}</span>. This booking
            will be created at <span className="font-medium">{activeLocationName}</span>, and the
            confirmation they receive will show that branch.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="scheduledAt">Date & time</Label>
          <Input
            id="scheduledAt"
            name="scheduledAt"
            type="datetime-local"
            value={scheduledAt}
            required
            disabled={pending}
            onChange={(e) => pickTime(e.target.value)}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="durationMinutes">Duration (min)</Label>
          <Input
            id="durationMinutes"
            name="durationMinutes"
            type="number"
            min={15}
            max={480}
            step={15}
            value={duration}
            onChange={(e) => {
              setDuration(e.target.value === "" ? "" : Number(e.target.value));
              setTimeWarning(null);
            }}
            required
            disabled={pending}
          />
        </div>
      </div>

      <fieldset disabled={pending} className="flex flex-col gap-2 rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">Free times</legend>
        <SlotPicker
          key={`${slotMinutes}-${visit}`}
          visit={visit}
          locationId={activeLocationId}
          durationMinutes={slotMinutes}
          value={scheduledAt}
          onChange={pickTime}
          theme="staff"
          primaryColor="#ffb020"
        />
        <p className="text-xs text-muted-foreground">
          To squeeze a car in at a busy time, type it in the box above.
        </p>
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="type">Type</Label>
        <select
          id="type"
          name="type"
          value={type}
          onChange={(e) => handleTypeChange(e.target.value)}
          required
          disabled={pending}
          className={inputClass}
        >
          <option value="" disabled style={{ background: "var(--background)", color: "var(--muted-foreground)" }}>
            — Select type —
          </option>
          {services.length > 0 ? (
            // Group by category
            (() => {
              const cats = [...new Set(services.map((s) => s.category))];
              return cats.map((cat) => (
                <optgroup key={cat} label={cat.charAt(0).toUpperCase() + cat.slice(1)} style={{ background: "var(--background)", color: "var(--muted-foreground)" }}>
                  {services.filter((s) => s.category === cat).map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}{fmt(s.price)} · {s.duration_minutes}min
                    </option>
                  ))}
                </optgroup>
              ));
            })()
          ) : (
            FALLBACK_TYPES.map((t) => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))
          )}
        </select>
        <input type="hidden" name="serviceId" value={selectedServiceId} />
      </div>

      {forBuyer && inspectionPlace !== "garage" && (
        <StaffVisitFields locationId={activeLocationId} place={inspectionPlace} visit={visit} onVisitChange={setVisitChosen} disabled={pending} />
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="notes">Notes</Label>
        <textarea
          id="notes"
          name="notes"
          rows={3}
          placeholder="Optional notes about this appointment"
          disabled={pending}
          className={inputClass + " resize-none"}
        />
      </div>

      {bays.length > 0 && !visit && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bayId">Bay (optional)</Label>
          <select id="bayId" name="bayId" disabled={pending} className={inputClass}>
            <option value="">— Unassigned —</option>
            {bays.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}{b.description ? ` — ${b.description}` : ""}
              </option>
            ))}
          </select>
        </div>
      )}

      <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
        <input type="checkbox" name="sendConfirmation" defaultChecked disabled={pending} />
        Send confirmation to customer (email + SMS)
      </label>

      {timeWarning && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-ws-amber-border bg-ws-amber-bg px-3 py-2 text-sm text-ws-amber dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            {timeWarning} Press Create anyway to book it, or pick a different time.
          </p>
        </div>
      )}

      {creditWarning && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-ws-amber-border bg-ws-amber-bg px-3 py-2 text-sm text-ws-amber dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <CreditCard aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{creditWarning} Press Create anyway to book it.</p>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}

      <div className="flex gap-2 pt-2">
        <Button type="submit" disabled={!customerId} loading={pending}>
          {timeWarning || creditWarning ? "Create anyway" : "Create booking"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          nativeButton={false}
          render={<Link href={cancelHref}>Cancel</Link>}
        />
      </div>
    </form>
  );
}
