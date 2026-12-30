import { setActiveLocation } from "@/app/staff/active-location-actions";
import { trySave } from "@/lib/try-save";

/**
 * Switch to a branch and open its guided setup. Switching first means that
 * leaving the chat lands on the branch being set up, not the previous one.
 */
export async function openBranchSetup(locationId: string): Promise<{ error?: string }> {
  const res = await trySave(() => setActiveLocation(locationId));
  if (res.error) return res;
  // Full navigation: the setup page renders outside the staff shell.
  window.location.assign(`/staff/onboarding?branch=${encodeURIComponent(locationId)}`);
  return {};
}
