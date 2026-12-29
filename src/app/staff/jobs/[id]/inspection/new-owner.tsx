"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/confirm-provider";
import type { BuyersCar } from "@/lib/pre-purchase-server";
import { confirmNewOwner } from "./actions";
import { trySave } from "@/lib/try-save";

export function NewOwner({ inspectionId, car, canConfirm }: { inspectionId: string; car: BuyersCar; canConfirm: boolean }) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (!car.boughtAt) return null;
  const { buyer, owner, vehicle } = car;
  const oldOwner = owner && owner.id !== buyer.id ? owner : null;

  async function handleConfirm() {
    const ok = await confirm({
      title: `Make ${buyer.name} the owner of ${vehicle.registration}?`,
      description: `It moves from ${oldOwner!.name} to ${buyer.name}, and so do its reminders. Past jobs and invoices stay with ${oldOwner!.name}.`,
      confirmLabel: "Change owner",
    });
    if (!ok) return;
    setError(null);
    startTransition(async () => {
      const result = await trySave(() => confirmNewOwner(inspectionId));
      if ("error" in result) setError(result.error);
    });
  }

  return (
    <section className="flex flex-col gap-2 rounded-lg border border-ws-amber-border p-4 text-sm">
      <h2 className="font-semibold">
        {buyer.name} bought this car on {new Date(car.boughtAt).toLocaleDateString("en-GB", { timeZone: "Europe/London" })}
      </h2>
      {oldOwner && (
        <>
          <p>
            It&apos;s still on file for{" "}
            <Link href={`/staff/customers/${oldOwner.id}`} className="underline">
              {oldOwner.name}
            </Link>
            . Check that they&apos;ve sold it before you change the owner.
            {!canConfirm && " Someone who can edit customers has to do this."}
          </p>
          {canConfirm && (
            <Button className="self-start" onClick={handleConfirm} loading={pending}>
              Make {buyer.name} the owner
            </Button>
          )}
        </>
      )}
      {car.quoteWanted && (
        <p>
          They&apos;d like a quote for the repairs.
          {oldOwner ? " You can create it here once the car is theirs." : " Price up the findings below, then send it from Quotes."}
        </p>
      )}
      {error && <p role="alert" className="text-ws-red">{error}</p>}
    </section>
  );
}
