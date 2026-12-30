import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { MANUAL } from "../../../../docs/help/manual.content";

// The built manual is a committed file, so a section added to the source stays
// invisible to staff until somebody rebuilds it: `npm run help:build` (words) or
// `npm run help:gen` (new pictures too).
describe("the built manual", () => {
  it.each(["user-guide.html", "user-guide-customer.html"])("%s has every section", (file) => {
    const html = fs.readFileSync(`docs/internal/${file}`, "utf-8");
    const built = new Set([...html.matchAll(/<section class="[^"]*" id="([^"]+)"/g)].map((m) => m[1]));
    const missing = MANUAL.parts
      .filter((part) => file === "user-guide.html" || part.name !== "Staff guide")
      .flatMap((part) => {
        const portal = { "Customer guide": "customer", "Staff guide": "staff" }[part.name] ?? "concept";
        return part.sections.map((s) => `${portal}-${s.id}`);
      })
      .filter((id) => !built.has(id));
    expect(missing).toEqual([]);
  });
});
