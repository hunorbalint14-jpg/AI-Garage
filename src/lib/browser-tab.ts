import type { Metadata } from "next";
import { safeBrandColor } from "@/lib/brand-color";
import { HOME_DESCRIPTION, PLATFORM_URL } from "@/lib/platform-seo";

type Garage = { name: string; primary_color: string | null };

/** A garage's initials on its colour, drawn by app/garage-icon.png. Its logo is often too wide for a tab. */
export function garageIconUrl(garage: Garage, size: 64 | 180 | 512 = 64): string {
  const initials = garage.name
    .split(/\s+/)
    .flatMap((w) => [...w].slice(0, 1))
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const query = new URLSearchParams({ t: initials, c: safeBrandColor(garage.primary_color).slice(1), s: String(size) });
  return `/garage-icon.png?${query}`;
}

/** What a garage's customer pages show in the browser tab, on a phone's home screen and in link previews: the garage, not us. */
export function garageTab(garage: Garage) {
  const picture = { url: garageIconUrl(garage, 512), width: 512, height: 512, alt: garage.name };
  return {
    // Previews take each page's own title.
    description: null,
    openGraph: { type: "website", siteName: garage.name || undefined, images: picture },
    twitter: { card: "summary", images: picture },
    applicationName: garage.name,
    manifest: null,
    icons: {
      icon: { url: garageIconUrl(garage), sizes: "64x64", type: "image/png" },
      apple: { url: garageIconUrl(garage, 180), sizes: "180x180" },
    },
    other: {
      "msapplication-TileColor": safeBrandColor(garage.primary_color),
      "msapplication-TileImage": garageIconUrl(garage, 180),
    },
  } satisfies Metadata;
}

/** For a garage's page on our main address, which can't tell the garage from the web address. Null (a dead link) gives a plain grey icon. */
export function garagePageMetadata(title: string, garage: Garage | null | undefined): Metadata {
  return {
    ...garageTab(garage ?? { name: "", primary_color: null }),
    title: { absolute: garage ? `${title} · ${garage.name}` : title },
  };
}

/** What our own pages and the staff portal show there. */
export const AI_GARAGE_TAB = {
  description: HOME_DESCRIPTION,
  openGraph: {
    title: "AI Garage",
    description: HOME_DESCRIPTION,
    siteName: "AI Garage",
    type: "website",
    images: [
      { url: "/brand/icon/png/apple-app-store-1024.png", width: 1024, height: 1024, alt: "AI Garage" },
    ],
  },
  twitter: {
    card: "summary",
    title: "AI Garage",
    description: HOME_DESCRIPTION,
    images: ["/brand/icon/png/apple-app-store-1024.png"],
  },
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
  other: {
    "msapplication-TileColor": "#22c55e",
    "msapplication-TileImage": "/brand/icon/png/favicon-192.png",
  },
} satisfies Metadata;

/** For our own marketing pages: its title, its one address and a wide preview picture. */
export function marketingMetadata(path: string, title: string, description: string): Metadata {
  const url = `${PLATFORM_URL}${path}`;
  const images = `${PLATFORM_URL}/opengraph-image`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: { ...AI_GARAGE_TAB.openGraph, title, description, url, images },
    twitter: { ...AI_GARAGE_TAB.twitter, card: "summary_large_image", title, description, images },
  };
}
