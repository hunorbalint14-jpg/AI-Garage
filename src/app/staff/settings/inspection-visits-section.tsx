"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { VISIT_PLACES, type VisitSettings } from "@/lib/visits";
import { trySave } from "@/lib/try-save";
import { saveInspectionVisits } from "./inspection-visits-actions";
import { SettingsCard } from "./settings-card";

export function InspectionVisitsSection({
  locationId,
  locationName,
  initial,
  canManage,
  canMeasure,
}: {
  locationId: string;
  locationName: string;
  initial: VisitSettings;
  canManage: boolean;
  /** The platform can look up driving distances. */
  canMeasure: boolean;
}) {
  const [place, setPlace] = useState(initial.place);
  const [charge, setCharge] = useState(initial.charge);
  const [further, setFurther] = useState(initial.further);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ error: string } | { success: true } | null>(null);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setResult(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => setResult(await trySave(() => saveInspectionVisits(formData))));
  }

  const number = (name: keyof VisitSettings, label: string, props: React.ComponentProps<typeof Input>) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`visits-${name}`} className="text-xs">{label}</Label>
      <Input
        id={`visits-${name}`}
        name={name}
        type="number"
        required
        defaultValue={initial[name] ? String(initial[name]) : ""}
        className="w-36"
        {...props}
      />
    </div>
  );

  const mileage = (
    <>
      <div className="flex flex-wrap items-end gap-3">
        {charge === "set_fee" &&
          number("minimumFee", "Minimum fee, including any VAT (£)", { min: 0, max: 1000, step: "0.01", defaultValue: initial.further ? String(initial.minimumFee) : "" })}
        {number("pricePerMile", "Price per mile, including any VAT (£)", { min: 0.01, max: 20, step: "0.01" })}
        {number("maxMiles", "Furthest you'll go, one way (miles)", { min: 1, max: 200, step: "1" })}
      </div>
      <p className="text-xs text-muted-foreground">
        {charge === "set_fee" &&
          "The buyer pays the minimum fee plus every mile there and back. Make it at least your set fee, or a car just outside your areas could cost less than one inside. "}
        Miles are driving distance from this branch&apos;s address, measured with Google Maps. If they can&apos;t be measured, the
        buyer sends a booking without paying and you confirm the fee.
      </p>
      {!canMeasure && (
        <p className="text-xs text-ws-amber">
          Distances can&apos;t be measured yet, so for now you&apos;ll confirm the fee for every visit charged by the mile.
        </p>
      )}
    </>
  );

  return (
    <SettingsCard title={`Pre-purchase inspections at ${locationName}`} onEdit={() => setResult(null)}>
      <p className="text-sm text-muted-foreground">
          Where you inspect cars for people who want to buy one. You can go to the seller, for a call-out fee that&apos;s added to
          the price of the inspection.
        </p>

      <form onSubmit={handleSubmit}>
        <input type="hidden" name="locationId" value={locationId} />
        <fieldset disabled={pending || !canManage} className="flex flex-col gap-4">
          <div role="radiogroup" aria-label="Where you do inspections" className="flex flex-col gap-1.5 text-sm">
            {Object.entries(VISIT_PLACES).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="place"
                  value={value}
                  checked={place === value}
                  onChange={() => setPlace(value as VisitSettings["place"])}
                />
                {label}
              </label>
            ))}
          </div>

          {place !== "garage" && (
            <>
              <div role="radiogroup" aria-label="How you charge for a visit" className="flex flex-col gap-1.5 text-sm">
                <span className="text-xs font-medium">Call-out fee</span>
                <label className="flex items-center gap-2">
                  <input type="radio" name="charge" value="set_fee" checked={charge === "set_fee"} onChange={() => setCharge("set_fee")} />
                  A set fee for the area you cover
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="charge" value="per_mile" checked={charge === "per_mile"} onChange={() => setCharge("per_mile")} />
                  A charge per mile travelled, there and back
                </label>
              </div>

              {charge === "set_fee" ? (
                <>
                  <div className="flex flex-wrap items-start gap-3">
                    {number("fee", "Fee, including any VAT (£)", { min: 0, max: 1000, step: "0.01", defaultValue: String(initial.fee) })}
                    <div className="flex min-w-60 flex-1 flex-col gap-1.5">
                      <Label htmlFor="visits-areas" className="text-xs">Postcode areas you cover</Label>
                      <Input id="visits-areas" name="areas" required defaultValue={initial.areas.join(", ")} placeholder="SM1, SM2, CR0" />
                      <p className="text-xs text-muted-foreground">
                        The first half of the postcode. SM1 covers SM1 only, and CR covers every CR postcode.
                      </p>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="further" checked={further} onChange={(e) => setFurther(e.target.checked)} />
                    Also go further, for a minimum fee plus a charge per mile
                  </label>
                  {further && mileage}
                </>
              ) : (
                mileage
              )}

              <div className="flex flex-wrap items-end gap-3">
                {number("travelMinutes", "Travel time each way (minutes)", { min: 0, max: 180, step: "5", defaultValue: String(initial.travelMinutes) })}
                {number("atOnce", "Visits at the same time", { min: 1, max: 20, step: "1" })}
              </div>
              <p className="text-xs text-muted-foreground">
                Travel time is kept free before and after each visit. Visits don&apos;t use a bay. The number of visits at the
                same time is how many mechanics you can have out at once.
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="suggestAddresses" defaultChecked={initial.suggestAddresses} aria-describedby="visits-suggest-note" />
                Suggest addresses as people type them
              </label>
              <p id="visits-suggest-note" className="text-xs text-muted-foreground">
                This sends what buyers and your staff type in the postcode and address boxes to Google Maps, which uses it under{" "}
                <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer" className="underline">Google&apos;s privacy policy</a>.
                If you publish your own privacy policy, mention it there.
              </p>
              <p className="rounded-md border border-ws-amber-border p-3 text-xs">
                Before you offer visits, check that your motor trade insurance covers pre-purchase inspections, road tests in
                customers&apos; cars, and work away from the garage.
              </p>
            </>
          )}

          <Button type="submit" variant="outline" loading={pending} className="self-start">Save</Button>
        </fieldset>
      </form>

      {!canManage && <p className="text-xs text-muted-foreground">You don&apos;t have permission to change this.</p>}
      <div aria-live="polite" className="text-sm">
        {result && ("error" in result ? <p className="text-ws-red">{result.error}</p> : <p className="text-ws-green">Saved.</p>)}
      </div>
    </SettingsCard>
  );
}
