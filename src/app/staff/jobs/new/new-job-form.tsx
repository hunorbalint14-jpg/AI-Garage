"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startWalkIn } from "@/app/staff/bookings/actions";
import { CustomerVehiclePicker } from "@/components/staff/customer-vehicle-picker";
import type { PickerCustomer } from "@/app/staff/customer-picker-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";

const inputClass =
  "w-full rounded-md border border-black/20 dark:border-white/25 bg-background text-foreground px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

export function NewJobForm({
  services,
  initialCustomer,
  initialVehicleId,
  branchId,
}: {
  services: { id: string; name: string; minutes: number }[];
  initialCustomer: PickerCustomer | null;
  initialVehicleId: string | null;
  branchId: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [vehicleId, setVehicleId] = useState(initialVehicleId ?? "");
  const [serviceId, setServiceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [creditWarning, setCreditWarning] = useState<string | null>(null);
  const service = services.find((s) => s.id === serviceId);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = new FormData(e.currentTarget);
    if (creditWarning) form.set("confirmCredit", "1");
    startTransition(async () => {
      const result = await trySave(() => startWalkIn(form));
      if ("error" in result) setError(result.error);
      else if ("creditWarning" in result) setCreditWarning(result.creditWarning);
      else router.push(result.jobId ? `/staff/jobs/${result.jobId}` : `/staff/bookings/${result.bookingId}`);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex max-w-2xl flex-col gap-4 rounded-lg border p-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <CustomerVehiclePicker
          customerLabel="Registration, name or phone"
          vehicleLabel="Car"
          initialCustomer={initialCustomer}
          initialVehicleId={initialVehicleId}
          disabled={pending}
          onCustomerChange={() => setCreditWarning(null)}
          onVehicleChange={setVehicleId}
          branchId={branchId}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="service">What is it in for?</Label>
        <select
          id="service"
          name="serviceId"
          value={serviceId}
          onChange={(e) => setServiceId(e.target.value)}
          disabled={pending}
          className={inputClass}
        >
          <option value="">Something else</option>
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {service ? (
          <>
            <input type="hidden" name="type" value={service.name} />
            <input type="hidden" name="durationMinutes" value={Math.min(480, Math.max(15, service.minutes))} />
          </>
        ) : (
          <Input name="type" aria-label="Describe the work" placeholder="e.g. Noise from the front left wheel" required maxLength={120} disabled={pending} />
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="notes">Notes (optional)</Label>
        <textarea id="notes" name="notes" rows={3} disabled={pending} className={inputClass + " resize-none"} />
      </div>

      {creditWarning && (
        <p role="alert" className="rounded-md border border-ws-amber-border bg-ws-amber-bg px-3 py-2 text-sm text-ws-amber">
          {creditWarning} Press Start anyway to carry on.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-ws-red">
          {error}
        </p>
      )}

      <div className="flex gap-2 pt-2">
        <Button type="submit" disabled={!vehicleId} loading={pending}>
          {creditWarning ? "Start anyway" : "Start job"}
        </Button>
        <Button type="button" variant="outline" disabled={pending} nativeButton={false} render={<Link href="/staff/jobs">Cancel</Link>} />
      </div>
    </form>
  );
}
