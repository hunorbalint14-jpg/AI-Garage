"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addCustomer, addVehicle, dvlaLookup } from "@/app/staff/customers/actions";
import type { PickerCustomer, PickerVehicle } from "@/app/staff/customer-picker-actions";
import { trySave } from "@/lib/try-save";

/** Adds a car by its plate. Its details are a bonus: the plate is saved even if the lookup fails. */
async function addCar(customerId: string, plate: string): Promise<{ error: string } | { vehicle: PickerVehicle }> {
  const registration = plate.trim().toUpperCase();
  const found = await trySave(() => dvlaLookup(registration));
  const { make, model, year, motExpiry } =
    "error" in found ? { make: null, model: null, year: null, motExpiry: null } : found.vehicle;
  const car = new FormData();
  car.set("registration", registration);
  car.set("make", make ?? "");
  car.set("model", model ?? "");
  car.set("year", year ? String(year) : "");
  car.set("motExpiry", motExpiry ?? "");
  const added = await trySave(() => addVehicle(customerId, car));
  return "error" in added ? added : { vehicle: { id: added.vehicleId, registration, make, model, year } };
}

/** For a customer we know, in a car we don't. */
export function NewVehicleField({
  customerId,
  onAdded,
  onCancel,
}: {
  customerId: string;
  onAdded: (vehicle: PickerVehicle) => void;
  onCancel: () => void;
}) {
  const [plate, setPlate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    setError(null);
    startTransition(async () => {
      const added = await addCar(customerId, plate);
      if ("error" in added) setError(added.error);
      else onAdded(added.vehicle);
    });
  }

  return (
    <div role="group" aria-label="New car" className="flex flex-col gap-2">
      <Label htmlFor="new-vehicle-registration">Registration of the new car</Label>
      <Input
        id="new-vehicle-registration"
        value={plate}
        autoComplete="off"
        autoFocus
        className="uppercase"
        disabled={pending}
        onChange={(e) => setPlate(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault(); // it would submit the form around us
          save();
        }}
      />
      {error && (
        <p role="alert" className="text-sm text-ws-red">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={save} loading={pending}>
          Save car
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={pending}>
          Back
        </Button>
      </div>
    </div>
  );
}

// Adds a customer, and their car, without leaving the form the picker is in.
// Not a <form>: it sits inside one.
export function NewCustomerFields({
  initialName,
  branchId,
  withVehicle,
  onAdded,
  onCancel,
}: {
  initialName: string;
  branchId?: string;
  withVehicle: boolean;
  onAdded: (customer: PickerCustomer, vehicleId: string, note: string | null) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState({ fullName: initialName, phone: "", email: "", registration: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    setError(null);
    startTransition(async () => {
      const form = new FormData();
      form.set("fullName", values.fullName);
      form.set("phone", values.phone);
      form.set("email", values.email);
      const saved = await trySave(() => addCustomer(form));
      if ("error" in saved) {
        setError(saved.error);
        return;
      }
      const customer: PickerCustomer = {
        id: saved.customerId,
        full_name: values.fullName.trim(),
        email: values.email.trim() || null,
        phone: values.phone.trim() || null,
        preferredLocationId: branchId ?? null,
        vehicles: [],
      };
      if (!withVehicle || !values.registration.trim()) {
        onAdded(customer, "", null);
        return;
      }
      const added = await addCar(saved.customerId, values.registration);
      if ("error" in added) onAdded(customer, "", `The customer is saved, but not the car: ${added.error}`);
      else onAdded({ ...customer, vehicles: [added.vehicle] }, added.vehicle.id, null);
    });
  }

  const field = (key: keyof typeof values, label: string, type = "text") => (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`new-customer-${key}`}>{label}</Label>
      <Input
        id={`new-customer-${key}`}
        type={type}
        value={values[key]}
        autoComplete="off"
        disabled={pending}
        onChange={(e) => setValues({ ...values, [key]: e.target.value })}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault(); // it would submit the form around us
          save();
        }}
      />
    </div>
  );

  return (
    <div role="group" aria-label="New customer" className="flex flex-col gap-3 rounded-md border p-3">
      {field("fullName", "Full name")}
      {field("phone", "Phone", "tel")}
      {field("email", "Email (optional with a phone number)", "email")}
      {withVehicle && field("registration", "Car registration (optional)")}
      {error && (
        <p role="alert" className="text-sm text-ws-red">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={save} loading={pending}>
          Save customer
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={pending}>
          Back to search
        </Button>
      </div>
    </div>
  );
}
