"use server";

import { findAddress, suggestAddresses, type AddressSuggestion, type FoundAddress } from "@/lib/address-lookup";
import { enforceRateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadVisitBranch } from "@/lib/visit-fee";
import { normalizePostcode } from "@/lib/visits";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Public, like the booking forms that use them. Nothing goes to Google unless
// the branch switched suggestions on: that's its instruction to share what
// people type. Each call is paid for, so they share one limit per visitor.
async function allowed(locationId: string): Promise<boolean> {
  if (!UUID_RE.test(String(locationId)) || !(await enforceRateLimit("address")).ok) return false;
  return (await loadVisitBranch(createAdminClient(), locationId)).settings.suggestAddresses;
}

export async function searchAddresses(
  locationId: string,
  input: string,
  session: string | null,
  postcode: string,
): Promise<{ session: string; near: boolean; suggestions: AddressSuggestion[] } | null> {
  const area = normalizePostcode(String(postcode));
  if (String(input).trim().length < (area ? 1 : 4) || !(await allowed(locationId))) return null;
  return suggestAddresses(String(input), session === null ? null : String(session), area);
}

export async function pickAddress(locationId: string, id: string, session: string): Promise<FoundAddress | null> {
  return (await allowed(locationId)) ? findAddress(String(id), String(session)) : null;
}
