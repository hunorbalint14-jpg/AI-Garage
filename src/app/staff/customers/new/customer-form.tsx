"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addCustomer } from "../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { trySave } from "@/lib/try-save";

export function CustomerForm() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => addCustomer(formData));
      if ("error" in result) {
        setError(result.error);
      } else {
        router.push(`/staff/customers/${result.customerId}`);
      }
    });
  }

  return (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle>New customer</CardTitle>
        <CardDescription>
          Add an email address, a phone number, or both.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(e) => { e.preventDefault(); handleSubmit(new FormData(e.currentTarget)); }} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="fullName">Full name</Label>
            <Input id="fullName" name="fullName" required autoComplete="off" />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="off"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="phone">Phone</Label>
            <Input
              id="phone"
              name="phone"
              type="tel"
              autoComplete="off"
              placeholder="07123 456789"
            />
          </div>

          {error && <p role="alert" className="text-sm text-ws-red">{error}</p>}

          <Button type="submit" loading={pending}>
            Save customer
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
