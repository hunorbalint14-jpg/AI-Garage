// Pre-purchase inspections at the seller's address. Pure, so client components
// can import it; the distance lookup is in visit-fee.ts.

export const VISIT_PLACES = {
  garage: "At the garage",
  seller: "At the seller's address",
  both: "Both, the buyer chooses",
} as const;

/** locations.inspection_visits. Money includes any VAT. */
export type VisitSettings = {
  place: keyof typeof VISIT_PLACES;
  charge: "set_fee" | "per_mile";
  /** Pounds, for a set fee. */
  fee: number;
  /** Start of the postcode, e.g. "SM1", or "CR" for all of Croydon. */
  areas: string[];
  /** With a set fee: also go outside the areas, for minimumFee plus pricePerMile. */
  further: boolean;
  /** Pounds, added to the miles outside the areas. */
  minimumFee: number;
  /** Pounds, charged there and back. */
  pricePerMile: number;
  /** Furthest drive, one way. */
  maxMiles: number;
  /** Each way. Kept free in the diary before and after the inspection. */
  travelMinutes: number;
  /** How many mechanics can be out on visits at the same time. */
  atOnce: number;
  /** Suggest addresses as people type them. What they type goes to Google. */
  suggestAddresses: boolean;
};

export const DEFAULT_VISITS: VisitSettings = {
  place: "garage",
  charge: "set_fee",
  fee: 0,
  areas: [],
  further: false,
  minimumFee: 0,
  pricePerMile: 0,
  maxMiles: 0,
  travelMinutes: 30,
  atOnce: 1,
  suggestAddresses: false,
};

export function parseVisitSettings(raw: unknown): VisitSettings {
  return raw && typeof raw === "object" ? { ...DEFAULT_VISITS, ...(raw as Partial<VisitSettings>) } : DEFAULT_VISITS;
}

const AREA_RE = /^[A-Z]{1,2}(\d[A-Z\d]?)?$/;

export function validateVisitSettings(form: FormData, hasAddress: boolean): { error: string } | { value: VisitSettings } {
  const text = (name: string) => ((form.get(name) as string | null) ?? "").trim();
  const place = text("place") as VisitSettings["place"];
  if (!Object.hasOwn(VISIT_PLACES, place)) return { error: "Choose where you do inspections." };
  if (place === "garage") return { value: DEFAULT_VISITS };

  const travelMinutes = Number(text("travelMinutes"));
  if (!Number.isInteger(travelMinutes) || travelMinutes < 0 || travelMinutes > 180) {
    return { error: "Travel time must be between 0 and 180 minutes." };
  }
  const atOnce = Number(text("atOnce"));
  if (!Number.isInteger(atOnce) || atOnce < 1 || atOnce > 20) return { error: "Visits at once must be between 1 and 20." };
  const shared = { ...DEFAULT_VISITS, place, travelMinutes, atOnce, suggestAddresses: form.get("suggestAddresses") === "on" };

  const pounds = (name: string) => Math.round(Number(text(name) || NaN) * 100) / 100;
  const charge = text("charge") === "per_mile" ? "per_mile" : "set_fee";
  const further = charge === "set_fee" && form.get("further") === "on";
  let mileage = {};
  if (charge === "per_mile" || further) {
    const pricePerMile = pounds("pricePerMile");
    if (!(pricePerMile > 0 && pricePerMile <= 20)) return { error: "Enter a price per mile, up to £20." };
    const maxMiles = Number(text("maxMiles"));
    if (!(maxMiles >= 1 && maxMiles <= 200)) return { error: "Furthest distance must be between 1 and 200 miles." };
    if (!hasAddress) return { error: "Add this branch's address first, so the miles can be worked out from it." };
    mileage = { pricePerMile, maxMiles };
  }
  if (charge === "per_mile") return { value: { ...shared, charge, ...mileage } };

  const fee = pounds("fee");
  if (!(fee >= 0 && fee <= 1000)) return { error: "Enter the call-out fee, up to £1,000. Use 0 if visits are free." };
  const areas = [...new Set(text("areas").toUpperCase().split(/[\s,;]+/).filter(Boolean))];
  if (areas.length === 0) return { error: "Enter the postcode areas you cover, such as SM1, CR0." };
  const wrong = areas.find((a) => !AREA_RE.test(a));
  if (wrong) return { error: `"${wrong.slice(0, 20)}" isn't the start of a postcode. Use areas such as SM1 or CR0.` };
  if (areas.length > 100) return { error: "Enter up to 100 postcode areas." };
  if (!further) return { value: { ...shared, charge, fee, areas } };

  const minimumFee = pounds("minimumFee");
  if (!(minimumFee >= 0 && minimumFee <= 1000)) return { error: "Enter the minimum fee for cars further away, up to £1,000." };
  return { value: { ...shared, charge, fee, areas, further, minimumFee, ...mileage } };
}

/** "sm14ab" → "SM1 4AB". Null when it isn't a full UK postcode. */
export function normalizePostcode(input: string): string | null {
  const m = /^([A-Z]{1,2}\d[A-Z\d]?)(\d[A-Z]{2})$/.exec(input.toUpperCase().replace(/\s+/g, ""));
  return m && `${m[1]} ${m[2]}`;
}

/** "SM1" covers SM1 but not SM11. "CR" covers every CR district, and "SW1" also covers SW1A. */
export function inAreas(postcode: string, areas: string[]): boolean {
  const district = postcode.split(" ")[0];
  return [district, district.replace(/(\d)[A-Z]$/, "$1"), district.replace(/\d.*$/, "")].some((d) => areas.includes(d));
}

export type VisitQuote =
  /** miles: there and back, only when charged per mile. minimumPence: the part of pence that isn't for miles. */
  | { kind: "fee"; pence: number; miles?: number; minimumPence?: number }
  | { kind: "too_far" }
  /** The distance lookup failed: the garage confirms the fee. Never guessed. */
  | { kind: "unknown" };

const METRES_PER_MILE = 1609.344;

/** False when a set fee, or a refusal, needs no distance lookup. */
export function chargesMiles(s: VisitSettings, postcode: string): boolean {
  return s.charge === "per_mile" || (s.further && !inAreas(postcode, s.areas));
}

/** drivingMetres is one way, or null when it couldn't be looked up. */
export function priceVisit(s: VisitSettings, postcode: string, drivingMetres: number | null): VisitQuote {
  if (!chargesMiles(s, postcode)) {
    return inAreas(postcode, s.areas) ? { kind: "fee", pence: Math.round(s.fee * 100) } : { kind: "too_far" };
  }
  if (drivingMetres === null) return { kind: "unknown" };
  // To a tenth of a mile first, so the buyer can check the sum.
  const oneWay = Math.round((drivingMetres / METRES_PER_MILE) * 10) / 10;
  if (oneWay > s.maxMiles) return { kind: "too_far" };
  const miles = Math.round(oneWay * 20) / 10;
  const minimumPence = s.charge === "set_fee" ? Math.round(s.minimumFee * 100) : 0;
  return {
    kind: "fee",
    pence: minimumPence + Math.round(miles * s.pricePerMile * 100),
    miles,
    ...(minimumPence > 0 && { minimumPence }),
  };
}

export type VisitDetails = { visit_postcode: string; visit_address: string; seller_name: string; seller_phone: string };

/** The seller's side of a booking form. */
export function readVisitDetails(form: FormData): { error: string } | { value: VisitDetails } {
  const text = (name: string, max: number) =>
    ((form.get(name) as string | null) ?? "").trim().replace(/\s*\n\s*/g, ", ").slice(0, max);
  const visit_postcode = normalizePostcode(text("visitPostcode", 20));
  if (!visit_postcode) return { error: "Enter the full postcode of where the car is, such as SM1 4AB." };
  const visit_address = text("visitAddress", 300);
  if (!visit_address) return { error: "Enter the address of where the car is." };
  const seller_name = text("sellerName", 120);
  const seller_phone = text("sellerPhone", 30);
  if (!seller_name || seller_phone.replace(/\D/g, "").length < 10) {
    return { error: "Enter the seller's name and phone number, so the mechanic can reach them on the day." };
  }
  return { value: { visit_postcode, visit_address, seller_name, seller_phone } };
}

type Visit = { visit_postcode?: string | null; visit_address?: string | null };

/** One line. Just the postcode once the seller's details are deleted, null when the car comes to the garage. */
export function visitAddressLine(b: Visit): string | null {
  return b.visit_postcode ? [b.visit_address, b.visit_postcode].filter(Boolean).join(", ") : null;
}

/** " for 24.6 miles there and back", with the sum spelled out when there's a minimum fee. Empty for a set fee. */
export function milesText(q: VisitQuote & { kind: "fee" }): string {
  if (q.miles === undefined) return "";
  const drive = `${q.miles} miles there and back`;
  return q.minimumPence ? `, which is ${poundsText(q.minimumPence / 100)} plus ${poundsText((q.pence - q.minimumPence) / 100)} for ${drive}` : ` for ${drive}`;
}

export function directionsUrl(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
}

export const callOutLabel = (postcode: string) => `Call-out fee, visit to ${postcode}`;

export const NO_LIFT_REASON = "No lift at this address";

/** The Stripe lines for a booking: the service, then the call-out fee on its own. */
export function checkoutLines(
  service: { name: string; description: string; pence: number },
  callOut: { postcode: string; pence: number } | null,
) {
  return [service, ...(callOut ? [{ name: callOutLabel(callOut.postcode), description: undefined, pence: callOut.pence }] : [])]
    .filter((l) => l.pence > 0)
    .map(({ pence, ...product_data }) => ({
      quantity: 1,
      price_data: { currency: "gbp", unit_amount: pence, product_data },
    }));
}

/** Splits a paid booking's net total into the service and the call-out fee. */
export function bookingInvoiceLines(args: {
  service: string;
  subtotal: number;
  vatRate: number;
  visitPostcode: string | null;
  /** Including VAT. */
  visitFee: number | null;
}): { description: string; net: number }[] {
  const { service, subtotal, vatRate, visitPostcode, visitFee } = args;
  if (!visitPostcode || !visitFee) return [{ description: service, net: subtotal }];
  const callOut = Math.min(subtotal, Math.round((visitFee / (1 + vatRate / 100)) * 100) / 100);
  const rest = Math.round((subtotal - callOut) * 100) / 100;
  return [
    ...(rest > 0 ? [{ description: service, net: rest }] : []),
    { description: callOutLabel(visitPostcode), net: callOut },
  ];
}

export const poundsText = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);

/** For messages. null = the distance lookup failed when they booked. */
export const visitFeeNote = (fee: number | null) =>
  fee === null
    ? "We'll confirm the call-out fee with you before the visit. There's nothing to pay for it until then."
    : `Call-out fee: ${poundsText(fee)}.`;

/** A seller's details are only for the visit. The postcode stays, for the invoice. */
export const NO_SELLER_DETAILS = { visit_address: null, seller_name: null, seller_phone: null };
export const SELLER_DETAILS_DAYS = 30;
