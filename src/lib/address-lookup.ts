import { randomUUID } from "node:crypto";
import { normalizePostcode } from "@/lib/visits";

// UK addresses as someone types, from Google Places. Google's terms let us save
// the one address a person picks for themselves, but not the list of
// suggestions, so nothing else here may be stored:
// https://developers.google.com/maps/documentation/places/web-service/policies#autocomplete

export type AddressSuggestion = { id: string; text: string };
/** line: all but the postcode. building: the number, name or flat. Any part can be empty. */
export type FoundAddress = { line: string; building: string; street: string; town: string; postcode: string };

const PLACES = "https://places.googleapis.com/v1";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACE_ID_RE = /^[\w-]{10,500}$/;

/** Null when it's switched off, refused or down: the person types the address themselves. */
async function askGoogle<T>(path: string, fields: string, body?: object): Promise<T | null> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(`${PLACES}/${path}`, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": fields },
      body: body && JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return (await res.json()) as T;
    console.error("[address-lookup] refused", { status: res.status });
  } catch (err) {
    console.error("[address-lookup] failed", err);
  }
  return null;
}

/** session groups one person's typing with their pick, which is how Google bills it. Pass back the one returned. */
export async function suggestAddresses(
  input: string,
  session: string | null,
): Promise<{ session: string; suggestions: AddressSuggestion[] } | null> {
  const sessionToken = session && UUID_RE.test(session) ? session : randomUUID();
  const found = await askGoogle<{ suggestions?: { placePrediction?: { placeId?: string; text?: { text?: string } } }[] }>(
    "places:autocomplete",
    "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text",
    {
      input: input.trim().slice(0, 200),
      sessionToken,
      includedRegionCodes: ["gb"],
      languageCode: "en-GB",
      // Homes and buildings only: the terms above don't cover businesses.
      includedPrimaryTypes: ["street_address", "premise", "subpremise"],
    },
  );
  if (!found) return null;
  const suggestions = (found.suggestions ?? []).flatMap(({ placePrediction: p }) =>
    p?.placeId && p.text?.text ? [{ id: p.placeId, text: p.text.text.replace(/, UK$/, "") }] : [],
  );
  return { session: sessionToken, suggestions };
}

export async function findAddress(id: string, session: string): Promise<FoundAddress | null> {
  if (!PLACE_ID_RE.test(id) || !UUID_RE.test(session)) return null;
  const place = await askGoogle<{ addressComponents?: { longText?: string; types?: string[] }[] }>(
    `places/${id}?languageCode=en-GB&sessionToken=${session}`,
    "addressComponents",
  );
  if (!place) return null;
  const part = (type: string) => place.addressComponents?.find((c) => c.types?.includes(type))?.longText ?? "";
  // Google can give the same number as both the premise and the street number.
  const buildings = [...new Set([part("subpremise"), part("premise"), part("street_number")])].filter(Boolean);
  const building = buildings.join(", ");
  const street = part("route");
  const town = part("postal_town") || part("locality");
  // "12 High Street", but "Rose Cottage, Mill Lane".
  const numbered = /^\d+[A-Za-z]?$/.test(buildings.at(-1) ?? "");
  const line = [...(numbered ? [`${building} ${street}`.trim()] : [building, street]), town].filter(Boolean).join(", ");
  return {
    line,
    building,
    street,
    town,
    postcode: normalizePostcode(part("postal_code")) ?? "",
  };
}
