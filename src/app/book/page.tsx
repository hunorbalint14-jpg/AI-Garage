import { getCurrentTenant } from "@/lib/tenant-data";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyQuoteAccess } from "@/lib/quote-links";
import { resolveDeferredBooking, type DeferredBookingContext } from "@/lib/deferred-followup";
import { resolveTyreCareBooking, type TyreCareBookingContext } from "@/lib/tyre-care-links";
import { matchTyreService, SERVICE_LABEL } from "@/lib/tyre-care-messages";
import { BookingWidgetForm } from "./booking-widget-form";
import { AnimatedBackground } from "@/components/animated-background";
import { parseWeeklyHours, formatWeeklySummary, APP_TZ } from "@/lib/business-hours";
import { cachedActiveServices, cachedLocationHours } from "@/lib/location-cache";
import { parseVisitSettings } from "@/lib/visits";
import { httpUrlOrNull } from "@/lib/safe-url";
import { onBrandColor } from "@/lib/brand-color";
import { addressOneLine } from "@/lib/garage-identity";

export const metadata = { title: "Book online" };

export default async function BookingWidgetPage({
  searchParams,
}: {
  searchParams: Promise<{ quote?: string; t?: string; dw?: string; tc?: string; branch?: string }>;
}) {
  const tenant = await getCurrentTenant();
  if (!tenant) redirect("/");

  const { quote: quoteSlug, t: quoteToken, dw: deferredToken, tc: tyreCareToken, branch: branchSlug } = await searchParams;

  const admin = createAdminClient();

  const { data: location } = await admin
    .from("locations")
    .select("id, name, organization:organizations!organization_id(id, name, phone, primary_color, logo_url, privacy_policy_url, stripe_account_id, stripe_charges_enabled)")
    .eq("id", tenant.location.id)
    .maybeSingle() as {
    data: {
      id: string;
      name: string;
      organization: {
        id: string;
        name: string;
        phone: string | null;
        primary_color: string;
        logo_url: string | null;
        privacy_policy_url: string | null;
        stripe_account_id: string | null;
        stripe_charges_enabled: boolean | null;
      } | null;
    } | null;
  };

  if (!location?.organization) redirect("/");

  const org = location.organization;

  // Every branch in the org + each branch's active services, so the widget's
  // branch picker can re-filter the services list per branch. The subdomain
  // resolves to the org; `location` (the main branch) is the default landing branch.
  type Service = {
    id: string;
    name: string;
    category: string;
    duration_minutes: number;
    price: number | null;
    pre_purchase: boolean;
  };
  const { data: branchData } = await admin
    .from("locations")
    .select("id, name, address, inspection_visits")
    .eq("organization_id", org.id)
    .order("name");
  const locations = ((branchData ?? []) as { id: string; name: string; address: string | null; inspection_visits: unknown }[]).map((l) => ({
    id: l.id,
    name: l.name,
    address: addressOneLine(l.address),
    inspectionPlace: parseVisitSettings(l.inspection_visits).place,
  }));

  // Per-branch weekly hours and the bookable services, from the per-location
  // cache, so anonymous widget traffic doesn't hit Postgres per page view.
  const todayKey = new Date().toLocaleDateString("en-CA", { timeZone: APP_TZ });
  const perBranch = await Promise.all(
    locations.map(async (l) => ({
      id: l.id,
      hours: await cachedLocationHours(l.id, todayKey),
      services: await cachedActiveServices(l.id),
    })),
  );

  const hoursByLocation: Record<string, string> = {};
  const servicesByLocation: Record<string, Service[]> = {};
  for (const b of perBranch) {
    hoursByLocation[b.id] = formatWeeklySummary(parseWeeklyHours(b.hours.weekly));
    servicesByLocation[b.id] = b.services.map((s) => ({ ...s, category: s.category ?? "" }));
  }
  // ?branch= comes from the widget code a garage puts on that branch's website.
  let defaultLocationId = tenant.locations.find((l) => l.slug === branchSlug)?.id ?? location.id;

  // If the visitor is already logged in as a customer, pre-fill the form
  // and skip the contact-details prompt.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let prefill: {
    customerId: string | null;
    fullName: string;
    email: string;
    phone: string;
  } | null = null;
  if (user?.email) {
    const { data: customer } = await admin
      .from("customers")
      .select("id, full_name, email, phone")
      .eq("organization_id", location.organization.id)
      .eq("email", user.email)
      .maybeSingle();
    if (customer) {
      prefill = {
        customerId: customer.id,
        fullName: customer.full_name ?? "",
        email: customer.email ?? user.email,
        phone: customer.phone ?? "",
      };
    } else {
      prefill = {
        customerId: null,
        fullName: "",
        email: user.email,
        phone: "",
      };
    }
  }

  const paymentsEnabled =
    !!org.stripe_account_id && !!org.stripe_charges_enabled;

  // If the customer arrived from a "Decline & book" quote link, prefetch the
  // quote context (items + total + customer details) so we can prefill the
  // form and surface "Booking based on quote from X" copy.
  type QuoteContext = {
    slug: string;
    token: string;
    title: string | null;
    items: { description: string; type: string; quantity: number; unit_price: number }[];
    total: number;
    customer: { full_name: string | null; email: string | null; phone: string | null } | null;
    vehicle: { registration: string | null } | null;
  } | null;
  let quoteContext: QuoteContext = null;
  if (quoteSlug && quoteToken) {
    // Accept both pending (rare race) and rebooked, since the customer just
    // pressed declineAndRebook which flipped the status.
    const verify = await verifyQuoteAccess(quoteSlug, quoteToken, ["rebooked", "pending"]);
    if (verify.ok && verify.quote.location_id === location.id) {
      const { data: items } = await admin
        .from("quote_items")
        .select("description, type, quantity, unit_price")
        .eq("quote_id", verify.quote.id)
        .order("sort_order");
      const { data: full } = await admin
        .from("quotes")
        .select("title, total, quote_type, customer:customers(full_name, email, phone), vehicle:vehicles(registration), job:jobs(customer:customers(full_name, email, phone), vehicle:vehicles(registration))")
        .eq("id", verify.quote.id)
        .maybeSingle();
      type PersonRef = { full_name: string | null; email: string | null; phone: string | null } | null;
      type FullRow = {
        title: string | null;
        total: number;
        quote_type: "job" | "standalone";
        customer: PersonRef;
        vehicle: { registration: string | null } | null;
        job: { customer: PersonRef; vehicle: { registration: string | null } | null } | null;
      };
      const fullRow = full as FullRow | null;
      if (fullRow) {
        // Standalone quotes carry customer/vehicle directly; DVI quotes derive
        // them from the parent job.
        const qCustomer = fullRow.quote_type === "job" ? fullRow.job?.customer ?? null : fullRow.customer;
        const qVehicle = fullRow.quote_type === "job" ? fullRow.job?.vehicle ?? null : fullRow.vehicle;
        quoteContext = {
          slug: quoteSlug,
          token: quoteToken,
          title: fullRow.title,
          items: (items ?? []).map((it) => it as { description: string; type: string; quantity: number; unit_price: number }),
          total: Number(fullRow.total),
          customer: qCustomer,
          vehicle: qVehicle,
        };
        // Prefill from the quote's customer if no auth-session prefill exists.
        if (!prefill && quoteContext.customer?.email) {
          prefill = {
            customerId: null,
            fullName: quoteContext.customer.full_name ?? "",
            email: quoteContext.customer.email,
            phone: quoteContext.customer.phone ?? "",
          };
        }
      }
    }
  }

  // Deferred-work follow-up link (#498): "?dw=<token>" from the recovery
  // message. Resolves to the outstanding items for a banner + prefill; the
  // token rides a hidden field to createBooking, which marks the covered
  // records recovered. An invalid/spent token degrades to the plain widget.
  let deferredContext: DeferredBookingContext | null = null;
  if (deferredToken) {
    deferredContext = await resolveDeferredBooking(admin, deferredToken);
    if (deferredContext && !prefill && deferredContext.customer?.email) {
      prefill = {
        customerId: deferredContext.customer.id,
        fullName: deferredContext.customer.full_name ?? "",
        email: deferredContext.customer.email,
        phone: deferredContext.customer.phone ?? "",
      };
    }
  }

  // Tyre-care link (#596): "?tc=<token>" from a recommendation message. Lands
  // on the customer's home branch with their car and — when the branch offers
  // a matching service — the service already chosen. The token rides a hidden
  // field to createBooking, which marks the recommendation converted. A spent
  // or unknown token degrades to the plain widget.
  let tyreContext: TyreCareBookingContext | null = null;
  let initialRegistration: string | null = null;
  let initialServiceId: string | null = null;
  if (tyreCareToken) {
    tyreContext = await resolveTyreCareBooking(admin, tyreCareToken);
    if (tyreContext) {
      if (!prefill && tyreContext.customer?.email) {
        prefill = {
          customerId: tyreContext.customer.id,
          fullName: tyreContext.customer.full_name ?? "",
          email: tyreContext.customer.email,
          phone: tyreContext.customer.phone ?? "",
        };
      }
      if (locations.some((l) => l.id === tyreContext!.locationId)) defaultLocationId = tyreContext.locationId;
      initialRegistration = tyreContext.vehicle?.registration ?? null;
      initialServiceId = matchTyreService(servicesByLocation[defaultLocationId] ?? [], tyreContext.serviceType);
    }
  }

  return (
    <div className="dark relative min-h-screen overflow-x-hidden bg-[#050c1a] text-white flex items-start justify-center p-4 pt-8">
      <AnimatedBackground brandColor={org.primary_color} />
      <main className="relative z-10 w-full max-w-lg rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:p-7 backdrop-blur-sm">
        {/* Header */}
        <div className="flex items-center gap-3 mb-5 pb-5 border-b border-white/10">
          {org.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={org.logo_url} alt={org.name} className="h-9 max-w-[120px] object-contain" />
          ) : (
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold shrink-0"
              style={{ backgroundColor: org.primary_color, color: onBrandColor(org.primary_color) }}
            >
              {org.name.split(/\s+/).map((w: string) => w[0]).join("").toUpperCase().slice(0, 2)}
            </div>
          )}
          <div className="flex-1">
            <p className="font-bold text-white leading-tight">{org.name}</p>
            {/* With several branches, the form shows the chosen one's address and hours. */}
            {locations.length === 1 && (
              <>
                {locations[0].address && <p className="text-xs text-gray-300">{locations[0].address}</p>}
                <p className="text-xs text-gray-400">Open {hoursByLocation[locations[0].id]}</p>
              </>
            )}
          </div>
          {prefill ? (
            <a
              href="/dashboard"
              target="_top"
              className="inline-flex min-h-11 shrink-0 items-center text-sm text-gray-300 underline hover:text-white"
            >
              My account →
            </a>
          ) : (
            <a
              href="/login?next=/book"
              target="_top"
              className="inline-flex min-h-11 shrink-0 items-center text-sm text-gray-300 underline hover:text-white"
            >
              Sign in →
            </a>
          )}
        </div>

        <h1 className="mb-4 text-xl font-bold">Book an appointment</h1>

        {deferredContext && (
          <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-amber-300 mb-1">Advised work</div>
            <p className="text-sm text-gray-300">
              Booking in the work we advised
              {deferredContext.vehicle?.registration ? ` for ${deferredContext.vehicle.registration}` : ""}.
            </p>
            <ul className="mt-2 text-xs text-gray-300 list-disc list-inside">
              {deferredContext.items.map((it, i) => (
                <li key={i}>
                  {it.description}
                  {it.price !== null && <span className="text-gray-400"> · £{it.price.toFixed(2)}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {tyreContext && (
          <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-amber-300 mb-1">Recommended</div>
            <p className="text-sm text-gray-300">
              Booking a {SERVICE_LABEL[tyreContext.serviceType]}
              {tyreContext.vehicle?.registration ? ` for ${tyreContext.vehicle.registration}` : ""}.
            </p>
            {tyreContext.reason && <p className="mt-1 text-xs text-gray-300">{tyreContext.reason}</p>}
          </div>
        )}

        {quoteContext && (
          <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-amber-300 mb-1">From quote</div>
            <p className="text-sm text-gray-300">
              Booking based on the additional-work quote you received{quoteContext.vehicle?.registration ? ` for ${quoteContext.vehicle.registration}` : ""}.
            </p>
            <ul className="mt-2 text-xs text-gray-300 list-disc list-inside">
              {quoteContext.items.map((it, i) => (
                <li key={i}>
                  {it.description} <span className="text-gray-400">· {it.type} · {it.quantity}×</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <BookingWidgetForm
          orgColor={org.primary_color}
          garageName={org.name}
          garagePhone={org.phone}
          locations={locations.map((l) => ({ ...l, hours: hoursByLocation[l.id] }))}
          servicesByLocation={servicesByLocation}
          defaultLocationId={defaultLocationId}
          privacyPolicyUrl={httpUrlOrNull(org.privacy_policy_url)}
          prefill={prefill}
          paymentsEnabled={paymentsEnabled}
          fromQuoteSlug={quoteContext?.slug ?? null}
          fromQuoteToken={quoteContext?.token ?? null}
          fromDeferredToken={deferredContext ? (deferredToken ?? null) : null}
          fromTyreCareToken={tyreContext ? (tyreCareToken ?? null) : null}
          initialRegistration={initialRegistration}
          initialServiceId={initialServiceId}
        />
      </main>
    </div>
  );
}
