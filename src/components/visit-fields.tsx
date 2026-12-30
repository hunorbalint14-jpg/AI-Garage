"use client";

import { useRef, useState, useTransition } from "react";
import { getVisitFee } from "@/app/book/visit-actions";
import { AddressInput } from "@/components/address-input";
import { milesText, normalizePostcode, poundsText, type VisitQuote, type VisitSettings } from "@/lib/visits";
import { trySave } from "@/lib/try-save";

export type VisitPlace = VisitSettings["place"];

/**
 * Where a pre-purchase inspection happens, and what going there costs. `place`
 * is what the branch offers; pass "garage" for any other service.
 */
export function useVisit(locationId: string, place: VisitPlace) {
  const [chosen, setChosen] = useState<"garage" | "seller">("garage");
  const [quote, setQuote] = useState<VisitQuote | { error: string } | null>(null);
  const [looking, startLookup] = useTransition();
  const latest = useRef(0);

  const [quotedFor, setQuotedFor] = useState(locationId);
  if (quotedFor !== locationId) {
    setQuotedFor(locationId);
    setQuote(null);
  }

  const visit = place === "seller" || (place === "both" && chosen === "seller");
  const known = quote && !("error" in quote) ? quote : null;

  function lookUp(postcode: string) {
    const turn = ++latest.current;
    setQuote(null);
    if (!postcode.trim()) return;
    startLookup(async () => {
      const result = await trySave(() => getVisitFee(locationId, postcode));
      if (turn === latest.current) setQuote(result);
    });
  }

  return {
    locationId,
    place,
    visit,
    setChosen,
    quote,
    looking,
    lookUp,
    clear: () => {
      latest.current++;
      setQuote(null);
    },
    /** Pence to add to the price. */
    feePence: visit && known?.kind === "fee" ? known.pence : 0,
    /** The garage has to confirm the fee, so nothing is paid now. */
    feeUnknown: visit && known?.kind === "unknown",
    /** False until there's a fee, or a request the garage can confirm. */
    ready: !visit || (known !== null && known.kind !== "too_far"),
  };
}

type Classes = { input: string; label: string; text: string; panel: string };

export function VisitFields({ state, classes, disabled }: { state: ReturnType<typeof useVisit>; classes: Classes; disabled: boolean }) {
  const { place, visit, quote, looking } = state;
  const [postcode, setPostcode] = useState("");
  const [address, setAddress] = useState("");
  if (place === "garage") return null;

  return (
    <fieldset className="flex flex-col gap-3" disabled={disabled}>
      <legend className={`mb-1.5 ${classes.label}`}>Where should we inspect the car?</legend>
      {place === "both" ? (
        <div className={`flex flex-col gap-1.5 ${classes.text}`}>
          {(
            [
              ["garage", "At the garage. You or the seller bring the car to us."],
              ["seller", "Where the car is now. We go to the seller, for a call-out fee."],
            ] as const
          ).map(([value, text]) => (
            <label key={value} className="flex items-start gap-2">
              <input
                type="radio"
                name="inspectAt"
                value={value}
                checked={(value === "seller") === visit}
                onChange={() => state.setChosen(value)}
                className="mt-0.5 h-4 w-4 shrink-0"
              />
              <span>{text}</span>
            </label>
          ))}
        </div>
      ) : (
        <>
          <input type="hidden" name="inspectAt" value="seller" />
          <p className={classes.text}>We go to the car, wherever the seller has it, for a call-out fee.</p>
        </>
      )}

      {visit && (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor="visit-postcode" className={classes.label}>Postcode of where the car is *</label>
            <input
              id="visit-postcode"
              name="visitPostcode"
              required
              maxLength={10}
              autoComplete="off"
              placeholder="SM1 4AB"
              value={postcode}
              onChange={(e) => {
                setPostcode(e.target.value.toUpperCase());
                if (normalizePostcode(e.target.value)) state.lookUp(e.target.value);
                else state.clear();
              }}
              onBlur={() => !quote && !looking && state.lookUp(postcode)}
              aria-describedby="visit-fee"
              className={`${classes.input} uppercase`}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="visit-address" className={classes.label}>Address *</label>
            <AddressInput
              key={state.locationId}
              locationId={state.locationId}
              postcode={postcode}
              id="visit-address"
              name="visitAddress"
              required
              maxLength={300}
              autoComplete="off"
              placeholder={normalizePostcode(postcode) ? "Start with the house number" : "House number, street and town"}
              className={classes.input}
              value={address}
              onValueChange={setAddress}
              onPick={(found) => {
                setAddress(found.line);
                setPostcode(found.postcode);
                if (found.postcode !== normalizePostcode(postcode)) state.lookUp(found.postcode);
              }}
            />
          </div>
          <input
            type="hidden"
            name="visitFeeShown"
            value={quote && "kind" in quote ? (quote.kind === "fee" ? String(quote.pence) : quote.kind) : ""}
          />
          <div id="visit-fee" aria-live="polite">
            {looking && <p className={classes.text}>Working out the call-out fee…</p>}
            {!looking && quote && <VisitQuoteText quote={quote} both={place === "both"} classes={classes} />}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="seller-name" className={classes.label}>Seller&apos;s name *</label>
              <input id="seller-name" name="sellerName" required maxLength={120} autoComplete="off" className={classes.input} />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="seller-phone" className={classes.label}>Seller&apos;s phone *</label>
              <input id="seller-phone" name="sellerPhone" type="tel" required maxLength={30} autoComplete="off" className={classes.input} />
            </div>
          </div>
          <p className={classes.text}>
            We only use the seller&apos;s details for this visit, and delete them 30 days after it.
          </p>
          <p className={classes.panel}>
            We don&apos;t have a lift there, so we can&apos;t check things that need the car raised, such as the underside, most of the
            suspension and the brake pads. Your report says what wasn&apos;t checked.
          </p>
        </>
      )}
    </fieldset>
  );
}

function VisitQuoteText({ quote, both, classes }: { quote: VisitQuote | { error: string }; both: boolean; classes: Classes }) {
  if ("error" in quote) return <p className={classes.panel}>{quote.error}</p>;
  if (quote.kind === "too_far") {
    return (
      <p className={classes.panel}>
        That&apos;s outside the area we visit.{both && " You can still choose an inspection at the garage."}
      </p>
    );
  }
  if (quote.kind === "unknown") {
    return (
      <p className={classes.panel}>
        We can&apos;t work out the call-out fee right now. Send your booking and we&apos;ll confirm the fee before the visit. There&apos;s
        nothing to pay now.
      </p>
    );
  }
  return (
    <p className={classes.panel}>
      <strong>Call-out fee: {poundsText(quote.pence / 100)}</strong>
      {quote.miles !== undefined && `${milesText(quote)}. Distance from Google Maps.`}
    </p>
  );
}
