import { createAdminClient } from "@/lib/supabase/admin";
import type { Persona } from "./personas";

/** A fresh prelive garage with its owner, as sign-up leaves it. */
export async function setupGarage(persona: Pick<Persona, "key" | "garageName" | "ownerName" | "plan">) {
  const admin = createAdminClient();
  const stamp = Date.now().toString(36);
  const slug = `persona-${persona.key}-${stamp}`.slice(0, 40).replace(/-+$/, "");
  const email = `owner+${stamp}@persona.example`;

  await admin.from("feature_flags").upsert({ key: "setup_copilot", enabled: true }, { onConflict: "key" });

  const { data: userRes, error: userErr } = await admin.auth.admin.createUser({
    email,
    password: `Persona-${stamp}-Pw1!`,
    email_confirm: true,
    user_metadata: { full_name: persona.ownerName },
  });
  if (userErr || !userRes.user) throw new Error(`createUser: ${userErr?.message}`);
  const billing =
    persona.plan === "pro"
      ? {
          tenant_plan: "pro",
          tenant_subscription_status: "active",
          tenant_current_period_end: new Date(Date.now() + 20 * 86400_000).toISOString(),
          tenant_trial_end: null,
        }
      : { tenant_plan: "starter", tenant_subscription_status: null, tenant_current_period_end: null, tenant_trial_end: null };
  const { data: org, error: orgErr } = await admin
    .from("organizations")
    .insert({ slug, name: persona.garageName, ...billing })
    .select("id")
    .single();
  if (orgErr || !org) throw new Error(`org: ${orgErr?.message}`);
  const { data: loc, error: locErr } = await admin
    .from("locations")
    .insert({ organization_id: org.id, slug, name: persona.garageName })
    .select("id, slug, name, live_at")
    .single();
  if (locErr || !loc) throw new Error(`location: ${locErr?.message}`);
  await admin.from("organizations").update({ primary_location_id: loc.id }).eq("id", org.id);
  const { error: linkErr } = await admin.from("org_users").insert({ user_id: userRes.user.id, organization_id: org.id, role: "owner" });
  if (linkErr) throw new Error(`org_users: ${linkErr.message}`);

  const location = loc as { id: string; slug: string; name: string; live_at: string | null };
  const ctx = {
    user: { id: userRes.user.id, email, fullName: persona.ownerName },
    sessionId: null,
    organization: { id: org.id as string, slug, name: persona.garageName, primary_location_id: location.id },
    location,
    activeLocation: location,
    accessibleLocations: [location],
    branding: { primaryColor: null, logoUrl: null, dpaVersion: null },
    tenantBilling: billing,
    orgRole: "owner" as const,
    locationRole: null,
    locationPermissions: null,
    motTester: false,
    motQcReviewer: false,
    platformAccess: false,
    supabase: admin as never,
  };
  return { admin, ctx };
}

type Garage = Awaited<ReturnType<typeof setupGarage>>;

/** What a garage that finished setup and went live has, for the runs that start after setup. */
export async function makeTrading({ admin, ctx }: Garage): Promise<Garage> {
  const day = { open: 480, close: 1080 };
  const liveAt = new Date().toISOString();
  const org = await admin
    .from("organizations")
    .update({ business_structure: "limited_company", vat_registered: true, vat_number: null, labour_charge_rate: 80, quote_deposit_pct: 10, ai_onboarded_at: liveAt })
    .eq("id", ctx.organization.id);
  if (org.error) throw new Error(`org settings: ${org.error.message}`);
  const loc = await admin
    .from("locations")
    .update({ live_at: liveAt, address: "1 High Street, Leeds LS1 4AB", business_hours: { 1: day, 2: day, 3: day, 4: day, 5: day, 6: { open: 480, close: 720 } } })
    .eq("id", ctx.location.id);
  if (loc.error) throw new Error(`branch settings: ${loc.error.message}`);
  const services = await admin.from("services").insert(
    [
      { name: "Full service", category: "servicing", price: 220, duration_minutes: 180, vat_included: true, vat_treatment: "standard" },
      { name: "Interim service", category: "servicing", price: 140, duration_minutes: 90, vat_included: true, vat_treatment: "standard" },
      { name: "MOT test (class 4)", category: "mot", price: 54.85, duration_minutes: 60, vat_included: true, vat_treatment: "outside_scope" },
    ].map((s) => ({ ...s, location_id: ctx.location.id, active: true })),
  );
  if (services.error) throw new Error(`services: ${services.error.message}`);
  const location = { ...ctx.location, live_at: liveAt };
  return { admin, ctx: { ...ctx, location, activeLocation: location, accessibleLocations: [location] } };
}

/** Add a second, prelive branch and switch to it, as Settings > Locations does. */
export async function addSecondBranch({ admin, ctx }: Garage, name: string): Promise<Garage> {
  const { data, error } = await admin
    .from("locations")
    .insert({ organization_id: ctx.organization.id, slug: `${ctx.organization.slug}-2`, name })
    .select("id, slug, name, live_at")
    .single();
  if (error || !data) throw new Error(`second branch: ${error?.message}`);
  const branch = data as Garage["ctx"]["location"];
  return { admin, ctx: { ...ctx, location: branch, activeLocation: branch, accessibleLocations: [...ctx.accessibleLocations, branch] } };
}
