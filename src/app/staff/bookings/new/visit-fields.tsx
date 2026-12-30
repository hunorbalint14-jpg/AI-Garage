"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AddressInput } from "@/components/address-input";
import { milesText, normalizePostcode, poundsText, type VisitSettings } from "@/lib/visits";
import { trySave } from "@/lib/try-save";
import { quoteVisitForStaff } from "../actions";

/** Where a pre-purchase inspection happens. Staff can type any fee, or have it worked out. */
export function StaffVisitFields({
  locationId,
  place,
  visit,
  onVisitChange,
  disabled,
}: {
  locationId: string;
  place: VisitSettings["place"];
  visit: boolean;
  onVisitChange: (visit: boolean) => void;
  disabled: boolean;
}) {
  const [postcode, setPostcode] = useState("");
  const [address, setAddress] = useState("");
  const [fee, setFee] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [looking, startLookup] = useTransition();

  function workOut() {
    setNote(null);
    startLookup(async () => {
      const quote = await trySave(() => quoteVisitForStaff(postcode));
      if ("error" in quote) return setNote(quote.error);
      if (quote.kind === "too_far") return setNote("That's outside the area you set for visits. You can still type a fee and go.");
      if (quote.kind === "unknown") return setNote("The distance couldn't be measured. Type the fee yourself.");
      setFee((quote.pence / 100).toFixed(2));
      setNote(
        quote.miles === undefined
          ? "Your set fee for that area."
          : `${poundsText(quote.pence / 100)}${milesText(quote)}. Distance from Google Maps.`,
      );
    });
  }

  return (
    <fieldset disabled={disabled} className="flex flex-col gap-4 rounded-md border p-4">
      <legend className="px-1 text-sm font-medium">Where is the inspection?</legend>
      <div className="flex flex-wrap gap-4 text-sm">
        {place === "both" && (
          <label className="flex items-center gap-2">
            <input type="radio" name="inspectAt" value="garage" checked={!visit} onChange={() => onVisitChange(false)} />
            At the garage
          </label>
        )}
        <label className="flex items-center gap-2">
          <input type="radio" name="inspectAt" value="seller" checked={visit} onChange={() => onVisitChange(true)} />
          At the seller&apos;s address
        </label>
      </div>
      {visit && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="visitPostcode">Postcode of where the car is</Label>
              <Input id="visitPostcode" name="visitPostcode" required maxLength={10} autoComplete="off" className="uppercase" value={postcode} onChange={(e) => setPostcode(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="visitAddress">Address</Label>
              <AddressInput
                locationId={locationId}
                postcode={postcode}
                id="visitAddress"
                name="visitAddress"
                required
                maxLength={300}
                autoComplete="off"
                placeholder={normalizePostcode(postcode) ? "Start with the house number" : "House number, street and town"}
                className="h-8 w-full min-w-0 rounded-lg border border-black/20 bg-transparent px-2.5 py-1 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 md:text-sm dark:border-white/25 dark:bg-white/5"
                value={address}
                onValueChange={setAddress}
                onPick={(found) => {
                  setAddress(found.line);
                  setPostcode(found.postcode);
                  if (found.postcode === normalizePostcode(postcode)) return;
                  setFee("");
                  setNote(null);
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sellerName">Seller&apos;s name</Label>
              <Input id="sellerName" name="sellerName" required maxLength={120} autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sellerPhone">Seller&apos;s phone</Label>
              <Input id="sellerPhone" name="sellerPhone" type="tel" required maxLength={30} autoComplete="off" />
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="visitFee">Call-out fee, including any VAT (£)</Label>
              <Input id="visitFee" name="visitFee" type="number" min="0" max="1000" step="0.01" required className="w-36" value={fee} onChange={(e) => setFee(e.target.value)} />
            </div>
            <Button type="button" variant="outline" onClick={workOut} loading={looking} disabled={!postcode.trim()}>
              Work out the fee
            </Button>
          </div>
          <p aria-live="polite" className="text-xs text-muted-foreground">
            {note ?? "Check the seller has agreed to the visit, and to you having their name and number. We delete them 30 days after it."}
          </p>
        </>
      )}
    </fieldset>
  );
}
