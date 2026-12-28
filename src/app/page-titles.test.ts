import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// Without its own title a page's browser tab reads only the garage's name, so open tabs look the same.
it("every page names its browser tab", () => {
  const app = join(process.cwd(), "src/app");
  const untitled = readdirSync(app, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith("page.tsx"))
    .filter((f) => {
      const src = readFileSync(join(app, f), "utf8");
      const onlyRedirects = !/return[\s(]*</.test(src);
      return !onlyRedirects && !/export (const metadata|const generateMetadata|async function generateMetadata)\b/.test(src);
    });
  expect(untitled).toEqual([]);
});
