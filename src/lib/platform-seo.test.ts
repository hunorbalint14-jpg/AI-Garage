import { existsSync } from "node:fs";
import type { Metadata } from "next";
import { expect, it } from "vitest";
import { metadata as free } from "@/app/(marketing)/free-garage-management-software/page";
import { metadata as mot } from "@/app/(marketing)/mot-reminder-software/page";
import { metadata as branches } from "@/app/(marketing)/multi-branch-garage-software/page";
import { metadata as pricing } from "@/app/(marketing)/pricing/page";
import { marketingMetadata } from "./browser-tab";
import { HOME_DESCRIPTION, HOME_TITLE, PLATFORM_URL, platformJsonLd, PUBLIC_PAGES } from "./platform-seo";

const MARKETING: Record<string, Metadata> = {
  "/": marketingMetadata("/", HOME_TITLE, HOME_DESCRIPTION),
  "/pricing": pricing,
  "/free-garage-management-software": free,
  "/mot-reminder-software": mot,
  "/multi-branch-garage-software": branches,
};

it.each(Object.entries(MARKETING))("gives search engines a short title, a description and one address for %s", (path, meta) => {
  const { absolute } = meta.title as { absolute: string };
  expect(absolute.length).toBeLessThanOrEqual(60);
  expect(meta.description!.length).toBeLessThanOrEqual(160);
  expect(meta.alternates?.canonical).toBe(`${PLATFORM_URL}${path}`);
  expect(PUBLIC_PAGES).toContain(path);
});

it("lists only pages that exist", () => {
  expect(PUBLIC_PAGES.filter((p) => !["", "/(marketing)"].some((group) => existsSync(`src/app${group}${p}/page.tsx`)))).toEqual([]);
});

it("gives search engines the real plan prices", () => {
  const app = platformJsonLd()["@graph"][1] as { offers: { name: string; price: string }[] };
  expect(app.offers.map((o) => `${o.name} ${o.price}`)).toEqual(["Starter 0.00", "Pro 49.00", "Growth 149.00"]);
});
