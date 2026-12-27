import type { createAdminClient } from "@/lib/supabase/admin";
import { computeMemberDiscount, evaluateCoverage, getCustomerPlanState } from "@/lib/service-plans";
import { tenantOrigin } from "@/lib/stripe";

type Row = {
  status: string;
  paid_at: string | null;
  customer_id: string;
  location_id: string;
  covered_by_plan: boolean;
  visit_postcode: string | null;
  visit_fee: number | null;
  service: { id: string; price: number | null; pre_purchase: boolean } | null;
  location: { organization: { slug: string; stripe_account_id: string | null; stripe_charges_enabled: boolean | null } | null } | null;
};

/**
 * What's still to pay online for a confirmed inspection, and the link to pay
 * it: staff booked it, or its call-out fee was only set afterwards. Null when
 * there's nothing to pay or the garage can't take cards.
 */
export async function inspectionToPay(
  admin: ReturnType<typeof createAdminClient>,
  bookingId: string,
): Promise<{ pence: number; url: string } | null> {
  const { data } = await admin
    .from("bookings")
    .select(
      "status, paid_at, customer_id, location_id, covered_by_plan, visit_postcode, visit_fee, service:services(id, price, pre_purchase), location:locations(organization:organizations!organization_id(slug, stripe_account_id, stripe_charges_enabled))",
    )
    .eq("id", bookingId)
    .maybeSingle();
  const b = data as unknown as Row | null;
  const org = b?.location?.organization;
  if (!b?.service?.pre_purchase || b.status !== "scheduled" || b.paid_at) return null;
  if (!org?.stripe_account_id || !org.stripe_charges_enabled) return null;
  if (b.visit_postcode && b.visit_fee === null) return null;

  // Same price as booking online.
  let servicePence = 0;
  if (!b.covered_by_plan) {
    const price = Number(b.service.price ?? 0);
    servicePence = Math.round(price * 100);
    const coverage = evaluateCoverage(await getCustomerPlanState(admin, b.customer_id, b.location_id), {
      id: b.service.id,
      pricePence: servicePence,
    });
    // Their plan includes it, but nothing is reserved: the job's invoice takes it off.
    if (coverage.kind === "covered") return null;
    if (coverage.kind === "discount") {
      servicePence = Math.max(0, servicePence - Math.round(computeMemberDiscount(price, coverage.config) * 100));
    }
  }
  const pence = servicePence + (b.visit_postcode ? Math.round(Number(b.visit_fee) * 100) : 0);
  return pence > 0 ? { pence, url: `${tenantOrigin(org.slug)}/book/${bookingId}/pay` } : null;
}
