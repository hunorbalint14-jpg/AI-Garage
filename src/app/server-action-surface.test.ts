import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Every exported async function in a "use server" file is a public endpoint
// anyone can POST to, whether or not the UI calls it. These files used to
// export helpers with no authentication of their own (AI Scan alerts #4, #23,
// #24). Pin their public surface so such a helper can't quietly come back:
// anything that must only run after the caller is authorised belongs in a
// plain lib module.

function serverActionExports(relPath: string): string[] {
  const src = readFileSync(join(process.cwd(), relPath), "utf8");
  // Some files start with a UTF-8 byte-order mark; drop it before checking.
  const body = src.charCodeAt(0) === 0xfeff ? src.slice(1) : src;
  expect(body.trimStart().startsWith("\"use server\"")).toBe(true);
  return [...src.matchAll(/^export\s+async\s+function\s+(\w+)/gm)].map((m) => m[1]).sort();
}

describe("server action surface", () => {
  it("the public quote page exposes only the token-checked actions", () => {
    expect(serverActionExports("src/app/quote/[slug]/actions.ts")).toEqual(
      ["approveQuote", "askQuoteQuestion", "declineAndRebook", "declineQuote"],
    );
  });

  it("automations no longer exposes the unauthenticated task seeder", () => {
    expect(serverActionExports("src/app/staff/automations/actions.ts")).not.toContain("ensureDefaultTasks");
  });

  it("products no longer exposes the unauthenticated catalogue seeder", () => {
    expect(serverActionExports("src/app/staff/products/actions.ts")).not.toContain("seedDefaultProducts");
  });
});
