import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// Vercel can stop a function as soon as it has answered, so work nobody waits
// for may never happen. Hand it to after() instead (issue #788).
it("no server file starts work without waiting for it or using after()", () => {
  const offenders = ["src/app", "src/lib"].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .flatMap((f) => {
        const source = readFileSync(join(dir, f), "utf8");
        if (/^["']use client["']/m.test(source)) return [];
        return source
          .split("\n")
          .filter((line) => /^\s*(void [\w.]+|(push|void)\w+(To|In)Accounting)\(/.test(line))
          .map((line) => `${dir}/${f}: ${line.trim()}`);
      }),
  );
  // deferAudit's fallback, for when after() has no request to run in.
  expect(offenders).toEqual(["src/app/staff/jobs/actions.ts: void logAudit(args);"]);
});
