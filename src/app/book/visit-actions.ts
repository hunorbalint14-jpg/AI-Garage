"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { enforceRateLimit } from "@/lib/rate-limit";
import { loadVisitBranch, quoteVisit } from "@/lib/visit-fee";
import { normalizePostcode, type VisitQuote } from "@/lib/visits";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Public, like the booking form that calls it. Only gives back what the buyer would pay. */
export async function getVisitFee(locationId: string, rawPostcode: string): Promise<VisitQuote | { error: string }> {
  const postcode = normalizePostcode(String(rawPostcode));
  if (!postcode) return { error: "Enter the full postcode, such as SM1 4AB." };
  if (!UUID_RE.test(String(locationId))) return { error: "Garage not found." };
  const limit = await enforceRateLimit("visitFee");
  if (!limit.ok) return { error: "Too many lookups. Try again later, or call the garage." };

  const branch = await loadVisitBranch(createAdminClient(), locationId);
  if (branch.settings.place === "garage") return { error: "This branch only does inspections at the garage." };
  return quoteVisit(branch, postcode);
}
