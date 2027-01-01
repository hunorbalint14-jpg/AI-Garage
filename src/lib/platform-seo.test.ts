import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { HOME_DESCRIPTION, HOME_TITLE, platformJsonLd, PUBLIC_PAGES } from "./platform-seo";

it("keeps the title and description short enough for search results", () => {
  expect(HOME_TITLE.length).toBeLessThanOrEqual(60);
  expect(HOME_DESCRIPTION.length).toBeLessThanOrEqual(160);
});

it("lists only pages that exist", () => {
  expect(PUBLIC_PAGES.filter((p) => !existsSync(`src/app${p}/page.tsx`))).toEqual([]);
});

it("gives search engines the real plan prices", () => {
  const app = platformJsonLd()["@graph"][1] as { offers: { name: string; price: string }[] };
  expect(app.offers.map((o) => `${o.name} ${o.price}`)).toEqual(["Starter 0.00", "Pro 49.00", "Growth 149.00"]);
});
