import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// An error line that isn't an alert is silent for someone using a screen reader (issue #1032).
const ERROR_LINE =
  /\{(?:\w+\.)?(?:\w*[eE]rror|err|msg)(?!\.digest)(?:\??\.\w+)?(?: === \w+)?(?: && !\w+)? && (?:\(\s*)?<(?:p|span|div)\s(?:[^>]|=>)*>/g;

it('every error line on a page has role="alert"', () => {
  const silent = ["src/app", "src/components"].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
      .flatMap((f) =>
        [...readFileSync(join(dir, f), "utf8").matchAll(ERROR_LINE)]
          .filter(([tag]) => !tag.includes("role="))
          .map(([tag]) => `${dir}/${f}: ${tag}`),
      ),
  );
  expect(silent).toEqual([]);
});
