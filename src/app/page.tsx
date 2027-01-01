import Link from "next/link";
import { Car, Bell, ShieldCheck } from "lucide-react";
import { getCurrentTenant } from "@/lib/tenant-data";
import { AnimatedBackground } from "@/components/animated-background";
import { MarketingLandingPage } from "@/components/marketing/landing-page";
import { loadMiniSite } from "@/lib/minisite-data";
import { MiniSitePage } from "@/components/minisite/mini-site";
import { HOME_TITLE, PLATFORM_URL } from "@/lib/platform-seo";
import { AI_GARAGE_TAB } from "@/lib/browser-tab";
import { siteTitle, siteDescription, tenantBaseUrl } from "@/lib/minisite-seo";
import { createAdminClient } from "@/lib/supabase/admin";
import { cachedActiveServices } from "@/lib/location-cache";
import { formatWeeklySummary, hasSavedHours, parseWeeklyHours } from "@/lib/business-hours";
import { PhoneLink } from "@/components/phone-link";
import type { Metadata } from "next";
import { onBrandColor } from "@/lib/brand-color";

// Tenant metadata (#507 PR 3): published orgs get real local-business
// metadata + canonical; unpublished tenant splashes are noindexed; the apex
// marketing page adds its own title, address and wide preview picture.
const PREVIEW_PICTURE = `${PLATFORM_URL}/opengraph-image`;

export async function generateMetadata(): Promise<Metadata> {
  const tenant = await getCurrentTenant();
  if (!tenant) {
    return {
      title: { absolute: HOME_TITLE },
      alternates: { canonical: `${PLATFORM_URL}/` },
      openGraph: { ...AI_GARAGE_TAB.openGraph, title: HOME_TITLE, url: `${PLATFORM_URL}/`, images: PREVIEW_PICTURE },
      twitter: { ...AI_GARAGE_TAB.twitter, card: "summary_large_image", title: HOME_TITLE, images: PREVIEW_PICTURE },
    };
  }
  const site = await loadMiniSite(tenant.organization.id);
  if (!site) return { robots: { index: false, follow: false } };
  const base = tenantBaseUrl(site.org.slug);
  const title = siteTitle(site);
  const description = siteDescription(site);
  return {
    title,
    description,
    alternates: { canonical: `${base}/` },
    openGraph: { title, description, url: `${base}/`, type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

type Branch = { id: string; name: string; address: string | null; business_hours: unknown };

/** What a visitor needs before they have an account: how to book, call and find the garage. */
async function loadVisitorInfo(organizationId: string) {
  const { data } = await createAdminClient()
    .from("organizations")
    .select("phone, locations:locations!organization_id(id, name, address, business_hours)")
    .eq("id", organizationId)
    .maybeSingle();
  const org = data as { phone: string | null; locations: Branch[] } | null;
  const branches = (org?.locations ?? []).sort((a, b) => a.name.localeCompare(b.name));
  const services = await Promise.all(branches.map((b) => cachedActiveServices(b.id)));
  return { phone: org?.phone ?? null, branches, takesBookings: services.some((s) => s.length > 0) };
}

function TenantPage({
  orgName,
  primaryColor,
  logoUrl,
  phone,
  branches,
  takesBookings,
}: {
  orgName: string;
  primaryColor: string;
  logoUrl: string | null;
} & Awaited<ReturnType<typeof loadVisitorInfo>>) {
  const main = {
    className: "rounded-xl px-8 py-3.5 text-base font-semibold transition-opacity hover:opacity-90 shadow-lg",
    style: { backgroundColor: primaryColor, color: onBrandColor(primaryColor), boxShadow: `0 12px 24px -8px ${primaryColor}60` },
  };
  const other = {
    className: "rounded-xl border border-white/10 bg-white/5 px-8 py-3.5 text-base font-semibold hover:bg-white/10 transition-colors backdrop-blur-sm",
  };
  return (
    <div className="min-h-screen bg-[#0b0d11] text-white overflow-x-hidden">
      <AnimatedBackground brandColor={primaryColor} />

      <nav className="relative z-10 flex items-center justify-between px-6 py-5 max-w-6xl mx-auto">
        <div className="flex items-center gap-3">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt={orgName} className="h-8 w-auto object-contain" />
          ) : (
            <div
              className="flex h-9 w-9 items-center justify-center rounded-lg text-sm font-bold"
              style={{ backgroundColor: primaryColor, color: onBrandColor(primaryColor) }}
            >
              {orgName.split(/\s+/).map((w) => w[0]).join("").toUpperCase().slice(0, 2)}
            </div>
          )}
          <span className="text-base font-semibold">{orgName}</span>
        </div>
        <Link
          href="/login"
          className="text-sm text-gray-300 hover:text-white transition-colors px-3 py-1.5"
        >
          Sign in →
        </Link>
      </nav>

      <section className="relative z-10 flex flex-col items-center text-center px-6 pt-20 pb-32">
        <div
          className="animate-fade-in-up inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm mb-8 backdrop-blur-sm"
          style={{
            borderColor: `${primaryColor}50`,
            backgroundColor: `${primaryColor}15`,
            color: "#fff",
          }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full animate-pulse"
            style={{ backgroundColor: primaryColor }}
          />
          Customer portal
        </div>

        <h1
          className="animate-fade-in-up max-w-3xl text-5xl font-extrabold leading-[1.1] tracking-tight sm:text-6xl"
          style={{ animationDelay: "0.1s", animationFillMode: "both" }}
        >
          Welcome to {orgName}
        </h1>

        <p
          className="animate-fade-in-up mt-6 max-w-xl text-lg text-gray-400"
          style={{ animationDelay: "0.2s", animationFillMode: "both" }}
        >
          {takesBookings
            ? "Book online in a few minutes. Sign in to see your vehicles, MOT history and reminders."
            : "View your vehicles, MOT history, and service schedule. Get reminders automatically when something is due."}
        </p>

        <div
          className="animate-fade-in-up mt-10 flex flex-wrap justify-center gap-4"
          style={{ animationDelay: "0.3s", animationFillMode: "both" }}
        >
          {takesBookings && (
            <Link href="/book" {...main}>
              Book now
            </Link>
          )}
          <Link href="/login" {...(takesBookings ? other : main)}>
            Sign in
          </Link>
          <Link href="/register" {...other}>
            Create account
          </Link>
        </div>

        <div className="mt-10 flex flex-col gap-4 text-sm text-gray-300">
          {phone && (
            <p>
              Call us on <PhoneLink phone={phone} className="font-semibold text-white underline" />
            </p>
          )}
          {branches.filter((b) => b.address || hasSavedHours(b.business_hours)).map((b) => (
            <div key={b.id}>
              {branches.length > 1 && <p className="font-semibold text-white">{b.name}</p>}
              {b.address && <p>{b.address}</p>}
              {hasSavedHours(b.business_hours) && <p>Open {formatWeeklySummary(parseWeeklyHours(b.business_hours))}</p>}
            </div>
          ))}
        </div>

        <div
          className="animate-fade-in mt-20 grid grid-cols-3 gap-6 max-w-2xl w-full"
          style={{ animationDelay: "0.5s", animationFillMode: "both" }}
        >
          {[
            { icon: ShieldCheck, label: "Secure portal" },
            { icon: Car, label: "Full vehicle history" },
            { icon: Bell, label: "Auto reminders" },
          ].map(({ icon: Icon, label }) => (
            <div
              key={label}
              className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center backdrop-blur-sm"
            >
              <Icon className="mx-auto mb-2 h-5 w-5" />
              <p className="text-xs text-gray-400">{label}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default async function Home() {
  const tenant = await getCurrentTenant();
  if (!tenant) return <MarketingLandingPage />;

  // Garage mini-site (#507): published orgs get the full marketing page;
  // everyone else keeps the splash below, unchanged.
  const site = await loadMiniSite(tenant.organization.id);
  if (site) return <MiniSitePage site={site} />;

  return (
    <TenantPage
      orgName={tenant.organization.name}
      primaryColor={tenant.organization.primary_color}
      logoUrl={tenant.organization.logo_url}
      {...(await loadVisitorInfo(tenant.organization.id))}
    />
  );
}
