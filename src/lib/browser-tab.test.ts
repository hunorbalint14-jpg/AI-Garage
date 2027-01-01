import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { garageIconUrl, garagePageMetadata, garageTab } from "./browser-tab";

const query = (url: string) => Object.fromEntries(new URL(url, "https://x.test").searchParams);

describe("garageIconUrl", () => {
  it("carries the garage's initials and colour", () => {
    expect(query(garageIconUrl({ name: " Smith  Motors Ltd", primary_color: "#0369a1" }))).toEqual({ t: "SM", c: "0369a1", s: "64" });
  });

  it("falls back to grey, and copes with a name that starts with an emoji", () => {
    expect(query(garageIconUrl({ name: "🔧 garage", primary_color: null }, 180))).toEqual({ t: "🔧G", c: "1f2937", s: "180" });
  });
});

it("a garage's tab and link previews have nothing of ours in them", () => {
  expect(JSON.stringify(garagePageMetadata("Deposit paid", null))).not.toMatch(/brand\/|favicon|AI ?Garage/);
  expect(JSON.stringify(garageTab({ name: "Smith Motors", primary_color: "#0369a1" }))).not.toMatch(/brand\/|favicon|AI ?Garage/);
});

// Customers see their garage, not us (docs/brand-guidelines.md, section 6).
it("customer pages don't use our loading mark", () => {
  const app = join(process.cwd(), "src/app");
  const ours = readdirSync(app, { recursive: true, encoding: "utf8" })
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f.endsWith(".tsx") && !/^(staff|admin)\//.test(f))
    .filter((f) => /ui\/aig-(spinner|loader)|\sloading=\{/.test(readFileSync(join(app, f), "utf8")));
  expect(ours).toEqual([]);
});
