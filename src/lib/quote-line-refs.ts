import type { SupabaseClient } from "@supabase/supabase-js";

// Quote lines may link a catalogue product and (job quotes) an eVHC finding.
// Both ids come from the client, and later steps read the linked rows with the
// service-role client: approving copies the product's cost price into the job,
// declining banks the finding as deferred work. So every linked id must belong
// to the quote's own branch, and every finding to the quote's own job
// (AI Scan alert #57).
//
// Not a "use server" module.

type LineRefs = { product_id?: string | null; inspection_item_id?: string | null };

const unique = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((v): v is string => !!v))];

/** Returns an error message, or null when every linked id is the branch's / job's own. */
export async function checkQuoteLineRefs(
  admin: SupabaseClient,
  items: LineRefs[],
  scope: { locationId: string; jobId?: string | null },
): Promise<string | null> {
  const productIds = unique(items.map((i) => i.product_id));
  if (productIds.length) {
    const { data, error } = await admin
      .from("products")
      .select("id")
      .in("id", productIds)
      .eq("location_id", scope.locationId);
    if (error) return "Couldn't check the quote's products. Try again.";
    const found = new Set(((data ?? []) as { id: string }[]).map((r) => r.id));
    if (productIds.some((id) => !found.has(id))) return "A product on this quote isn't in this branch's catalogue.";
  }

  const findingIds = unique(items.map((i) => i.inspection_item_id));
  if (findingIds.length) {
    if (!scope.jobId) return "Inspection findings can only be quoted on their own job.";
    const { data: rows, error } = await admin
      .from("inspection_items")
      .select("id, inspection_id")
      .in("id", findingIds);
    if (error) return "Couldn't check the quote's inspection findings. Try again.";
    const findings = (rows ?? []) as { id: string; inspection_id: string }[];
    if (findings.length !== findingIds.length) return "An inspection finding on this quote no longer exists.";
    const { data: inspections, error: inspErr } = await admin
      .from("inspections")
      .select("id")
      .in("id", unique(findings.map((f) => f.inspection_id)))
      .eq("job_id", scope.jobId)
      .eq("location_id", scope.locationId);
    if (inspErr) return "Couldn't check the quote's inspection findings. Try again.";
    const ownInspections = new Set(((inspections ?? []) as { id: string }[]).map((r) => r.id));
    if (findings.some((f) => !ownInspections.has(f.inspection_id))) {
      return "An inspection finding on this quote belongs to another job.";
    }
  }

  return null;
}
