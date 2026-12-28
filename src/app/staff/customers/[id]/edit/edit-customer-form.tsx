"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateCustomer } from "../../actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { CHANNELS, CHANNEL_LABEL } from "@/lib/preferred-channel";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

type Customer = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  preferred_channel: string | null;
};

export function EditCustomerForm({ customer }: { customer: Customer }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      const result = await updateCustomer(customer.id, formData);
      if ("error" in result) {
        setError(result.error);
      } else {
        router.push(`/staff/customers/${customer.id}`);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Customer details</CardTitle>
      </CardHeader>
      <CardContent>
        <form action={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="fullName">Full name</Label>
            <Input
              id="fullName"
              name="fullName"
              required
              defaultValue={customer.full_name ?? ""}
              autoComplete="name"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              name="email"
              type="email"
              required
              defaultValue={customer.email ?? ""}
              autoComplete="email"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="phone">Phone (optional)</Label>
            <Input
              id="phone"
              name="phone"
              type="tel"
              defaultValue={customer.phone ?? ""}
              autoComplete="tel"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="preferredChannel">Send reminders by</Label>
            <NativeSelect
              id="preferredChannel"
              name="preferredChannel"
              defaultValue={customer.preferred_channel ?? ""}
              aria-describedby="preferredChannelHint"
            >
              <option value="">Every channel you use</option>
              {CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {CHANNEL_LABEL[c]} only
                </option>
              ))}
            </NativeSelect>
            <p id="preferredChannelHint" className="text-xs text-muted-foreground">
              For MOT, service, road tax and booking reminders. If the one you pick can&apos;t be used, we try another.
            </p>
          </div>
          {error && <p className="text-sm text-ws-red">{error}</p>}
          <Button type="submit" loading={pending} className="self-start">
            Save changes
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
