import type { createAdminClient } from "@/lib/supabase/admin";
import { lookupVehicle } from "@/lib/dvla";

// Give a car that is on file without an owner (a pre-purchase inspection) to a
// customer. Returns its id, or null if there is no such car or it already has
// an owner. Only for staff, or a buyer holding the link to that car's report:
// someone booking online or by phone has only quoted a plate.
export async function claimOwnerlessVehicle(
  admin: ReturnType<typeof createAdminClient>,
  args: {
    organizationId: string;
    registration: string;
    customerId: string;
    details: Record<string, string | number | null>;
  },
): Promise<string | null> {
  const known = Object.fromEntries(Object.entries(args.details).filter(([, v]) => v !== null));
  const { data, error } = await admin
    .from("vehicles")
    // moted_elsewhere_at describes a lapsed customer, which the new owner isn't.
    .update({ ...known, customer_id: args.customerId, moted_elsewhere_at: null })
    .eq("organization_id", args.organizationId)
    .eq("registration", args.registration)
    .is("customer_id", null)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(`vehicle claim failed: ${error.message}`);
  return (data as { id: string } | null)?.id ?? null;
}

// The car a buyer wants inspected: the one on file with that registration,
// whoever owns it, or a new one nobody owns. Never tell the buyer which it was:
// the owner may be the seller, and another of the garage's customers.
export async function findOrAddBuyersCar(
  admin: ReturnType<typeof createAdminClient>,
  args: { organizationId: string; locationId: string; registration: string },
): Promise<{ id: string; registration: string; mot_expiry: string | null }> {
  const find = async () => {
    const { data, error } = await admin
      .from("vehicles")
      .select("id, registration, mot_expiry")
      .eq("organization_id", args.organizationId)
      .eq("registration", args.registration)
      .maybeSingle();
    if (error) throw new Error(`vehicle lookup failed: ${error.message}`);
    return data as { id: string; registration: string; mot_expiry: string | null } | null;
  };
  const onFile = await find();
  if (onFile) return onFile;

  const dvsa = await lookupVehicle(args.registration);
  const { make = null, model = null, year = null, motExpiry = null } = dvsa.success ? dvsa.vehicle : {};
  const { data, error } = await admin
    .from("vehicles")
    .insert({ location_id: args.locationId, registration: args.registration, make, model, year, mot_expiry: motExpiry })
    .select("id, registration, mot_expiry")
    .single();
  const added = error?.code === "23505" ? await find() : (data as { id: string; registration: string; mot_expiry: string | null } | null);
  if (!added) throw new Error(`vehicle insert failed: ${error?.message}`);
  return added;
}
