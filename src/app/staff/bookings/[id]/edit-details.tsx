"use client";

import { useState, useTransition } from "react";
import { updateBookingDetails } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";

const inputClass =
  "w-full rounded-md border border-black/20 dark:border-white/25 bg-background text-foreground px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

export type EditableDetails = {
  type: string;
  serviceId: string | null;
  durationMinutes: number;
  vehicleId: string | null;
  notes: string | null;
  services: { id: string; name: string; minutes: number }[];
  /** The customer's cars. Null when the car can't be changed. */
  vehicles: { id: string; label: string }[] | null;
  /** Why the service can't be changed, when it can't. */
  serviceFixed: string | null;
};

export function EditDetails({
  bookingId,
  details,
  onDone,
}: {
  bookingId: string;
  details: EditableDetails;
  onDone: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [minutes, setMinutes] = useState(String(details.durationMinutes));
  const known = details.services.some((s) => s.id === details.serviceId);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await trySave(() => updateBookingDetails(bookingId, form));
      if ("error" in result) setError(result.error);
      else onDone();
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex max-w-xl flex-col gap-3 rounded-md border p-3">
      {details.serviceFixed ? (
        <p className="text-sm text-muted-foreground">{details.serviceFixed}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="editService">Service</Label>
            <select
              id="editService"
              name="serviceId"
              defaultValue={known ? details.serviceId! : ""}
              onChange={(e) => {
                const s = details.services.find((x) => x.id === e.target.value);
                setMinutes(String(s && s.id !== details.serviceId ? s.minutes : details.durationMinutes));
              }}
              disabled={pending}
              className={inputClass}
            >
              {!known && <option value="">{details.type}</option>}
              {details.services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="editMinutes">Length (min)</Label>
            <Input
              id="editMinutes"
              name="durationMinutes"
              type="number"
              min={15}
              max={720}
              required
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              disabled={pending}
            />
          </div>
        </div>
      )}
      {details.vehicles && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="editVehicle">Car</Label>
          <select id="editVehicle" name="vehicleId" defaultValue={details.vehicleId ?? ""} disabled={pending} className={inputClass}>
            <option value="">No car</option>
            {details.vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="editNotes">Notes</Label>
        <textarea id="editNotes" name="notes" rows={3} defaultValue={details.notes ?? ""} disabled={pending} className={inputClass + " resize-none"} />
      </div>
      {error && (
        <p role="alert" className="text-sm text-ws-red">
          {error}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" variant="outline" size="sm" loading={pending}>
          Save details
        </Button>
        <p className="text-xs text-muted-foreground">The customer isn&apos;t told about these changes.</p>
      </div>
    </form>
  );
}
