import { TIERS } from "@/lib/tenant-plans";

// What search engines and link previews are told about AI Garage's own pages.
// A garage's pages have theirs in minisite-seo.ts.

/** Our own address, without www. */
export const PLATFORM_URL = `https://${process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "ai-garage.co.uk"}`;

/** Where people without an account can write to us. */
export const CONTACT_EMAIL = "support@ai-garage.co.uk";

/** Our public pages, for the sitemap. Add each new one here. */
export const PUBLIC_PAGES = [
  "/",
  "/pricing",
  "/free-garage-management-software",
  "/mot-reminder-software",
  "/multi-branch-garage-software",
  "/signup",
  "/privacy",
  "/legal/dpa",
];

/** Said wherever our public pages mention texts. Once Twilio is upgraded and a real text has arrived, remove it and the Growth line under LEFT_OUT in pricing/page.tsx. */
export const TEXTS_NOTE = "Texts and WhatsApp messages to customers aren't switched on yet. Email works today.";

export const HOME_TITLE = "AI Garage: garage management software for UK garages";
export const HOME_DESCRIPTION =
  "Garage management software for independent UK garages: bookings, job cards, MOT reminders, quotes, invoices and payments. Free plan, no card needed.";

export function platformJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${PLATFORM_URL}/#organization`,
        name: "AI Garage",
        url: `${PLATFORM_URL}/`,
        logo: `${PLATFORM_URL}/brand/icon/png/apple-app-store-1024.png`,
      },
      {
        "@type": "SoftwareApplication",
        name: "AI Garage",
        url: `${PLATFORM_URL}/`,
        description: HOME_DESCRIPTION,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        publisher: { "@id": `${PLATFORM_URL}/#organization` },
        offers: [TIERS.starter, TIERS.pro, TIERS.growth].map((t) => ({
          "@type": "Offer",
          name: t.name,
          price: (t.monthlyPence / 100).toFixed(2),
          priceCurrency: "GBP",
        })),
      },
    ],
  };
}
