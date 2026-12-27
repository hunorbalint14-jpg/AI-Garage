import type { createAdminClient } from "@/lib/supabase/admin";

// Give a car that is on file without an owner (a pre-purchase inspection) to a
// customer. Returns its id, or null if there is no such car or it already has
// an owner. For staff actions only: someone booking online or by phone has only
// quoted a plate.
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
