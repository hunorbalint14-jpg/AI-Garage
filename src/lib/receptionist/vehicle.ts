import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;

export type CallerVehicle =
  // Use this vehicle on the booking.
  | { vehicleId: string; onFileForSomeoneElse: false }
  // The registration exists but isn't this caller's: book without it and let
  // staff confirm. The caller is never told whose it is.
  | { vehicleId: null; onFileForSomeoneElse: true }
  // Nothing usable (no registration, or the insert failed).
  | { vehicleId: null; onFileForSomeoneElse: false };

// Resolve the vehicle for a phone booking WITHOUT changing who owns it.
//
// The caller is identified only by their phone number, and the registration is
// whatever they said. The old upsert (ignoreDuplicates: false) rewrote the
// existing vehicle's customer_id to the caller, so anyone could take over a
// stranger's car record by quoting its plate: it then showed in the caller's
// account with its stored details, and vanished from the owner's (AI Scan
// alert #36).
//
// Vehicles are unique per (organization_id, registration). An existing one is
// used only if it already belongs to this customer; otherwise it's left
// untouched. A new registration is created for the caller.
export async function resolveCallerVehicle(
  admin: Admin,
  args: { organizationId: string; locationId: string; customerId: string; registration: string | null },
): Promise<CallerVehicle> {
  const { organizationId, locationId, customerId, registration } = args;
  if (!registration) return { vehicleId: null, onFileForSomeoneElse: false };

  const { data: existing, error: lookupErr } = await admin
    .from("vehicles")
    .select("id, customer_id")
    .eq("organization_id", organizationId)
    .eq("registration", registration)
    .maybeSingle();
  if (lookupErr) return { vehicleId: null, onFileForSomeoneElse: false };

  if (existing) {
    const row = existing as { id: string; customer_id: string | null };
    return row.customer_id === customerId
      ? { vehicleId: row.id, onFileForSomeoneElse: false }
      : { vehicleId: null, onFileForSomeoneElse: true };
  }

  const { data: created, error: insertErr } = await admin
    .from("vehicles")
    .insert({ organization_id: organizationId, location_id: locationId, customer_id: customerId, registration })
    .select("id")
    .single();
  if (insertErr || !created) return { vehicleId: null, onFileForSomeoneElse: false };
  return { vehicleId: (created as { id: string }).id, onFileForSomeoneElse: false };
}
