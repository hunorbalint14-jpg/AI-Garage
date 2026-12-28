"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addCustomer, addVehicle, dvlaLookup } from "@/app/staff/customers/actions";
import type { PickerCustomer } from "@/app/staff/customer-picker-actions";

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
      const saved = await addCustomer(form);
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
      const registration = values.registration.trim().toUpperCase();
      if (!withVehicle || !registration) {
        onAdded(customer, "", null);
        return;
      }
      // The car's details are a bonus: save the plate even if the lookup fails.
      const found = await dvlaLookup(registration);
      const { make, model, year, motExpiry } =
        "error" in found ? { make: null, model: null, year: null, motExpiry: null } : found.vehicle;
      const car = new FormData();
      car.set("registration", registration);
      car.set("make", make ?? "");
      car.set("model", model ?? "");
      car.set("year", year ? String(year) : "");
      car.set("motExpiry", motExpiry ?? "");
      const added = await addVehicle(saved.customerId, car);
      if ("error" in added) onAdded(customer, "", `The customer is saved, but not the car: ${added.error}`);
      else
        onAdded({ ...customer, vehicles: [{ id: added.vehicleId, registration, make, model, year }] }, added.vehicleId, null);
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
        <Button type="button" size="sm" onClick={save} loading={pending}>
          Save customer
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel} disabled={pending}>
          Back to search
        </Button>
      </div>
    </div>
  );
}
