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

const metadata: Metadata = {
  description: "AI-powered garage management for independent UK workshops.",
  applicationName: "AI Garage",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/brand/icon/aigarage-favicon.svg", type: "image/svg+xml" },
      { url: "/brand/icon/png/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/brand/icon/png/favicon-192.png", sizes: "192x192", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [
      { url: "/brand/icon/png/apple-touch-icon.png", sizes: "180x180" },
      { url: "/brand/icon/png/apple-touch-icon-167.png", sizes: "167x167" },
      { url: "/brand/icon/png/apple-touch-icon-152.png", sizes: "152x152" },
    ],
  },
  openGraph: {
    title: "AI Garage",
    description: "AI-powered garage management for independent UK workshops.",
    siteName: "AI Garage",
    type: "website",
    images: [
      { url: "/brand/icon/png/apple-app-store-1024.png", width: 1024, height: 1024, alt: "AI Garage" },
    ],
  },
  twitter: {
    card: "summary",
    title: "AI Garage",
    description: "AI-powered garage management for independent UK workshops.",
    images: ["/brand/icon/png/apple-app-store-1024.png"],
  },
  other: {
    "msapplication-TileColor": "#22c55e",
    "msapplication-TileImage": "/brand/icon/png/favicon-192.png",
  },
};

// A garage's own pages carry the garage's name in the browser tab.
export async function generateMetadata(): Promise<Metadata> {
  const name = (await getCurrentTenant())?.organization.name ?? "AI Garage";
  return { ...metadata, title: { default: name, template: `%s · ${name}` } };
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
