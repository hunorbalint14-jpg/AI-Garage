"use server";

import { findAddress, suggestAddresses, type AddressSuggestion, type FoundAddress } from "@/lib/address-lookup";
import { enforceRateLimit } from "@/lib/rate-limit";

// Public, like the booking and quote pages that use them. Each call is a paid
// Google request, so they share one limit per visitor.

export async function searchAddresses(
  input: string,
  session: string | null,
): Promise<{ session: string; suggestions: AddressSuggestion[] } | null> {
  if (String(input).trim().length < 4 || !(await enforceRateLimit("address")).ok) return null;
  return suggestAddresses(String(input), session === null ? null : String(session));
}

export async function pickAddress(id: string, session: string): Promise<FoundAddress | null> {
  if (!(await enforceRateLimit("address")).ok) return null;
  return findAddress(String(id), String(session));
}
