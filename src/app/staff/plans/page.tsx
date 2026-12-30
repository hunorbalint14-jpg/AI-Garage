import Link from "next/link";
import { redirect } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { allRows } from "@/lib/all-rows";
import { PageHeader } from "@/components/staff/page-header";
import { PlansManager, type PlanRow, type ServiceOption } from "./plans-manager";

export const metadata = { title: "Service plans" };

export default async function PlansPage() {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "services")) redirect("/staff");

  const admin = createAdminClient();
  const [plansRes, orgRes, subsRes] = await Promise.all([
    admin
      .from("service_plans")
      .select(
        "id, location_id, name, description, price_monthly_pence, price_annual_pence, stripe_product_id, stripe_price_monthly_id, stripe_price_annual_id, active, discount_type, discount_value",
      )
      .eq("organization_id", ctx.organization.id)
      .order("active", { ascending: false })
      .order("name", { ascending: true }),
    admin
      .from("organizations")
      .select("stripe_account_id, stripe_charges_enabled")
      .eq("id", ctx.organization.id)
      .maybeSingle(),
    admin
      .from("plan_subscriptions")
      .select("service_plan_id, status")
      .eq("organization_id", ctx.organization.id)
      .in("status", ["active", "trialing", "past_due"]),
  ]);

  const counts = new Map<string, number>();
  for (const s of (subsRes.data ?? []) as { service_plan_id: string | null; status: string }[]) {
    if (s.service_plan_id) counts.set(s.service_plan_id, (counts.get(s.service_plan_id) ?? 0) + 1);
  }

  const planRows = (plansRes.data ?? []) as Omit<PlanRow, "subscriberCount" | "included">[];
  const planIds = planRows.map((p) => p.id);
  // A plan includes its own branch's services, so load those branches' too.
  const branchIds = [...new Set([ctx.location.id, ...planRows.map((p) => p.location_id)])];
  const [{ data: itemRows, error: itemsErr }, services] = await Promise.all([
    planIds.length
      ? admin
          .from("service_plan_items")
          .select("service_plan_id, service_id, quantity_per_period")
          .in("service_plan_id", planIds)
      : { data: [], error: null },
    allRows<ServiceOption>((from, to) =>
      admin
        .from("services")
        .select("id, name, location_id, active")
        .in("location_id", branchIds)
        .order("name", { ascending: true })
        .order("id")
        .range(from, to),
    ),
  ]);
  // Shown as "nothing included", the next save would make it true.
  if (itemsErr) throw new Error(itemsErr.message);
  const includedByPlan = new Map<string, { service_id: string; quantity_per_period: number }[]>();
  for (const it of (itemRows ?? []) as { service_plan_id: string; service_id: string; quantity_per_period: number }[]) {
    const list = includedByPlan.get(it.service_plan_id) ?? [];
    list.push({ service_id: it.service_id, quantity_per_period: Number(it.quantity_per_period) });
    includedByPlan.set(it.service_plan_id, list);
  }

  const plans = planRows.map((p) => ({
    ...p,
    subscriberCount: counts.get(p.id) ?? 0,
    included: includedByPlan.get(p.id) ?? [],
  }));

  const org = orgRes.data as { stripe_account_id: string | null; stripe_charges_enabled: boolean | null } | null;
  const connectReady = !!org?.stripe_account_id && !!org?.stripe_charges_enabled;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Service plans"
        description="Memberships customers pay for each month or year. Payments come through your Stripe account."
      />

      {!connectReady && (
        <div className="rounded-lg border border-ws-amber-border/40 bg-ws-amber-bg p-4 text-sm text-ws-amber">
          Customers can&apos;t join a plan until{" "}
          <Link href="/staff/settings?tab=payments" className="underline">online payments are set up</Link>.
          You can still write plans now.
        </div>
      )}

      <PlansManager plans={plans} services={services} locationId={ctx.location.id} />
    </div>
  );
}
