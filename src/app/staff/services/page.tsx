import { redirect } from "next/navigation";
import { requireStaffContext } from "@/lib/staff-context";
import { hasPermission } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { PageHeader } from "@/components/staff/page-header";
import { ServiceCard, AddServiceButton, type ServiceRow } from "./service-modal";

export const metadata = { title: "Services" };

const CATEGORY_ORDER = ["mot", "servicing", "brakes", "tyres", "exhausts", "clutch & gearbox", "electrics", "air conditioning", "diagnostics", "bodywork", "general"];

export default async function ServicesPage() {
  const ctx = await requireStaffContext();
  if (!hasPermission(ctx, "services")) redirect("/staff");

  const admin = createAdminClient();

  const [{ data: services }, { data: org }] = await Promise.all([
    admin
      .from("services")
      .select("id, name, category, description, price, duration_minutes, vat_included, vat_treatment, pre_purchase, active")
      .eq("location_id", ctx.location.id)
      .order("active", { ascending: false })
      .order("category", { ascending: true })
      .order("name", { ascending: true }),
    admin.from("organizations").select("vat_registered").eq("id", ctx.organization.id).maybeSingle(),
  ]);

  const rows = (services ?? []) as ServiceRow[];
  // The report comes from the health check screens, so no health checks, no option.
  const offerPrePurchase = await isFeatureEnabled("evhc");

  const options = { offerPrePurchase, vatRegistered: org?.vat_registered !== false };

  // Group by category
  const grouped = new Map<string, ServiceRow[]>();
  for (const s of rows) {
    const cat = s.category;
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat)!.push(s);
  }

  // Sort by category order
  const sorted = [...grouped.entries()].sort(([a], [b]) => {
    const ai = CATEGORY_ORDER.indexOf(a.toLowerCase());
    const bi = CATEGORY_ORDER.indexOf(b.toLowerCase());
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
  });

  function capitalize(s: string) {
    return s.split(" ").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Services"
        description="Manage the services your garage offers, prices, and durations."
        action={<AddServiceButton {...options} />}
      />

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center">
          <p className="text-xs text-ws-text-3">No services yet</p>
          <p className="mt-2 text-sm text-muted-foreground">Add your first service to get started.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {sorted.map(([category, categoryServices]) => (
            <section key={category}>
              <h2 className="text-xs font-semibold uppercase tracking-[0.04em] text-ws-text-3 mb-3">
                {capitalize(category)}
              </h2>
              <div className="grid sm:grid-cols-2 gap-3">
                {categoryServices.map((s) => (
                  <ServiceCard key={s.id} service={s} {...options} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
