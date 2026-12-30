import { createAdminClient } from "@/lib/supabase/admin";
import { verifyPlanInviteAccess } from "@/lib/plan-invites";
import { AnimatedBackground } from "@/components/animated-background";
import { PlanTerms } from "@/components/plan-terms";
import { LinkMessage } from "@/components/link-message";
import { SubscribeButtons } from "./subscribe-buttons";

export const metadata = { title: "Service plan" };

const fmt = (pence: number | null) =>
  pence == null ? null : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);

export default async function PlanInvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { slug } = await params;
  const { t } = await searchParams;

  const verified = await verifyPlanInviteAccess(slug, t ?? null);
  if (!verified.ok) {
    return (
      <LinkMessage title="Link no longer valid">
        This plan invitation has expired or was already used. Ask the garage for a new one.
      </LinkMessage>
    );
  }

  const invite = verified.invite;
  const admin = createAdminClient();
  const [planRes, locRes] = await Promise.all([
    admin
      .from("service_plans")
      .select("id, name, description, price_monthly_pence, price_annual_pence, active, discount_type, discount_value")
      .eq("id", invite.service_plan_id)
      .maybeSingle(),
    admin
      .from("locations")
      .select("name, address, reply_email, organization:organizations!organization_id(name, primary_color, logo_url, phone)")
      .eq("id", invite.location_id)
      .maybeSingle(),
  ]);

  const plan = planRes.data as
    | {
        id: string;
        name: string;
        description: string | null;
        price_monthly_pence: number | null;
        price_annual_pence: number | null;
        active: boolean;
        discount_type: "none" | "percent" | "fixed";
        discount_value: number;
      }
    | null;
  const loc = locRes.data as unknown as {
    name: string;
    address: string | null;
    reply_email: string | null;
    organization: { name: string; primary_color: string; logo_url: string | null; phone: string | null } | null;
  } | null;
  const org = loc?.organization;

  if (!plan || !plan.active || !org) {
    return <LinkMessage title="Plan not available">The garage no longer offers this plan. Contact them to ask about others.</LinkMessage>;
  }

  const { data: itemRows } = await admin
    .from("service_plan_items")
    .select("quantity_per_period, service:services(name)")
    .eq("service_plan_id", plan.id);
  const included = ((itemRows ?? []) as unknown as { quantity_per_period: number; service: { name: string } | null }[]).map(
    (it) => `${it.quantity_per_period}× ${it.service?.name ?? "service"}`,
  );

  const color = org.primary_color;
  const monthly = fmt(plan.price_monthly_pence);
  const annual = fmt(plan.price_annual_pence);
  const perk =
    plan.discount_type === "percent" && plan.discount_value > 0
      ? `${plan.discount_value}% off your invoices`
      : plan.discount_type === "fixed" && plan.discount_value > 0
        ? `${fmt(Math.round(plan.discount_value * 100))} off your invoices`
        : null;

  return (
    <div className="dark relative min-h-screen overflow-x-hidden bg-[#050c1a] text-white">
      <AnimatedBackground brandColor={color} />
      <main className="relative z-10 mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center px-6 py-12">
        <div className="w-full rounded-2xl border border-white/10 bg-white/[0.03] p-8 shadow-2xl backdrop-blur-md">
      {org.logo_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={org.logo_url} alt="" className="mb-4 h-10 w-auto object-contain" />
      )}
      <p className="text-sm font-semibold text-gray-300">{org.name}</p>
      <h1 className="mt-1 text-2xl font-bold">{plan.name}</h1>
      {plan.description && <p className="mt-2 text-sm text-gray-400">{plan.description}</p>}
      {perk && <p className="mt-2 text-sm font-medium">{perk}</p>}
      {included.length > 0 && (
        <p className="mt-2 text-sm text-gray-400">Each payment covers {included.join(", ")}</p>
      )}

      <div className="mt-6">
        <PlanTerms
          plan={{ monthlyPence: plan.price_monthly_pence, annualPence: plan.price_annual_pence, includesServices: included.length > 0 }}
          garage={{ orgName: org.name, locationName: loc.name, address: loc.address, phone: org.phone, email: loc.reply_email }}
        />
      </div>

      <p className="mb-3 mt-6 text-sm font-medium">How would you like to pay?</p>

      <SubscribeButtons slug={slug} token={t ?? ""} orgColor={color} monthly={monthly} annual={annual} />

      <p className="mt-6 text-xs text-gray-400">
        Secure card payment via Stripe.
      </p>
        </div>
      </main>
    </div>
  );
}
