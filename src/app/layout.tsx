import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { CookieBanner } from "@/components/cookie-banner";
import { ImpersonationBanner } from "@/components/impersonation-banner";
import { ConfirmProvider } from "@/components/confirm-provider";
import { OutOfDatePage } from "@/components/out-of-date-page";
import { SessionTimeout } from "@/components/session-timeout";
import { TrackPageview } from "@/components/track-pageview";
import { getCurrentTenant } from "@/lib/tenant-data";
import { AI_GARAGE_TAB, garageTab } from "@/lib/browser-tab";
import { tenantBaseUrl } from "@/lib/minisite-seo";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// globals.css maps the Tailwind token as `--font-sans: var(--font-sans)` under
// `@theme inline`, so `font-sans` reads whatever `--font-sans` is where it's
// used — and nothing defined it at the root: that declaration is
// self-referential (invalid), so every public page fell back to the browser
// serif. Define it here on <html>; the /staff and /admin layouts override the
// same variable inside their subtree for their own fonts, exactly as before.
const rootFontScope = { "--font-sans": "var(--font-geist-sans)" } as React.CSSProperties;

// A garage's own pages carry the garage's name and icon in the browser tab and in link previews.
export async function generateMetadata(): Promise<Metadata> {
  const org = (await getCurrentTenant())?.organization;
  const name = org?.name ?? "AI Garage";
  return {
    // Its preview pictures come from its own address: on ours, /opengraph-image is our card.
    ...(org ? { ...garageTab(org), metadataBase: new URL(tenantBaseUrl(org.slug)) } : AI_GARAGE_TAB),
    title: { default: name, template: `%s · ${name}` },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0b0d11" },
    { media: "(prefers-color-scheme: light)", color: "#22c55e" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      style={rootFontScope}
    >
      <body className="min-h-full flex flex-col">
        <ConfirmProvider>
          {children}
          <OutOfDatePage />
        </ConfirmProvider>
        <ImpersonationBanner />
        <CookieBanner />
        {/* Real-user TTFB/LCP/CLS per route → Vercel dashboard. Script + beacon
            are same-origin (/_vercel/speed-insights/*), so the CSP needs no change. */}
        <SpeedInsights />
        {/* First-party traffic beacon → /api/collect (same-origin, cookieless).
            Admin-host hits are dropped server-side. */}
        <TrackPageview />
        <SessionTimeout />
      </body>
    </html>
  );
}
