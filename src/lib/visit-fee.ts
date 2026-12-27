import type { createAdminClient } from "@/lib/supabase/admin";
import { addressOneLine } from "@/lib/garage-identity";
import { chargesMiles, parseVisitSettings, priceVisit, readVisitDetails, type VisitDetails, type VisitQuote, type VisitSettings } from "@/lib/visits";

type Admin = ReturnType<typeof createAdminClient>;

/**
 * One-way driving distance from Google, or null if it can't say. Only the
 * garage's address and the car's postcode are sent. Google's terms don't let us
 * keep the distance, so callers may show it but must store only the fee.
 */
async function drivingMetres(from: string, postcode: string): Promise<number | null> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.distanceMeters" },
      body: JSON.stringify({
        origin: { address: `${from}, UK` },
        destination: { address: `${postcode}, UK` },
        travelMode: "DRIVE",
        regionCode: "GB",
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error("[visit-fee] distance lookup refused", { status: res.status });
      return null;
    }
    const metres = ((await res.json()) as { routes?: { distanceMeters?: number }[] }).routes?.[0]?.distanceMeters;
    return typeof metres === "number" ? metres : null;
  } catch (err) {
    console.error("[visit-fee] distance lookup failed", err);
    return null;
  }
}

export async function loadVisitBranch(admin: Admin, locationId: string) {
  const { data, error } = await admin.from("locations").select("address, inspection_visits").eq("id", locationId).maybeSingle();
  if (error) throw new Error(`visit settings lookup failed: ${error.message}`);
  const row = data as { address: string | null; inspection_visits: unknown } | null;
  return { address: addressOneLine(row?.address), settings: parseVisitSettings(row?.inspection_visits) };
}

/** postcode must be normalised, and the branch must do visits. */
export async function quoteVisit(
  { address, settings }: { address: string | null; settings: VisitSettings },
  postcode: string,
): Promise<VisitQuote> {
  const metres = address && chargesMiles(settings, postcode) ? await drivingMetres(address, postcode) : null;
  return priceVisit(settings, postcode, metres);
}

export type BookedVisit = VisitDetails & { visit_fee: number | null; visit_travel_minutes: number };

/**
 * What an online form for a pre-purchase inspection says about where the car
 * is. Null = it comes to the garage. The fee is worked out again here, and
 * refused if it isn't the one the buyer was shown.
 */
export async function readOnlineVisit(
  admin: Admin,
  locationId: string,
  form: FormData,
): Promise<{ error: string } | { visit: BookedVisit | null; atOnce: number }> {
  const branch = await loadVisitBranch(admin, locationId);
  const { settings } = branch;
  const wantsVisit = form.get("inspectAt") === "seller";
  if (settings.place === "garage" || (settings.place === "both" && !wantsVisit)) {
    return wantsVisit ? { error: "This branch only does inspections at the garage." } : { visit: null, atOnce: 0 };
  }
  const details = readVisitDetails(form);
  if ("error" in details) return details;
  const quote = await quoteVisit(branch, details.value.visit_postcode);
  if (quote.kind === "too_far") {
    return {
      error: `${details.value.visit_postcode} is outside the area we visit.${settings.place === "both" ? " You can choose an inspection at the garage instead." : ""}`,
    };
  }
  const fee = quote.kind === "fee" ? quote.pence : null;
  if (form.get("visitFeeShown") !== (fee === null ? "unknown" : String(fee))) {
    return { error: "Check the call-out fee above, then book again." };
  }
  return {
    visit: { ...details.value, visit_fee: fee === null ? null : fee / 100, visit_travel_minutes: settings.travelMinutes },
    atOnce: settings.atOnce,
  };
}
