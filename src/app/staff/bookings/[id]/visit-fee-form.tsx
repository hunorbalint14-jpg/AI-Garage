"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trySave } from "@/lib/try-save";
import { setVisitFee } from "../actions";

/** Shown while the call-out fee couldn't be worked out from the distance. */
export function VisitFeeForm({ bookingId }: { bookingId: string }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-3 border-t pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        const fee = String(new FormData(e.currentTarget).get("fee"));
        startTransition(async () => {
          const result = await trySave(() => setVisitFee(bookingId, fee));
          if ("error" in result) setError(result.error);
        });
      }}
    >
      <p className="w-full text-sm">
        <strong>Set the call-out fee.</strong> The distance couldn&apos;t be measured when this was booked. The buyer gets the fee
        with their confirmation.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="visit-fee" className="text-xs">Fee, including any VAT (£)</Label>
        <Input id="visit-fee" name="fee" type="number" min="0" max="1000" step="0.01" required disabled={pending} className="w-36" />
      </div>
      <Button type="submit" variant="outline" loading={pending}>Save and tell the buyer</Button>
      {error && <p role="alert" className="w-full text-sm text-ws-red">{error}</p>}
    </form>
  );
}
