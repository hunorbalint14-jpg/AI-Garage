import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// A server action that rejects (the connection dropped) replaces the staff page
// with the error screen, and what was typed is gone (issue #998).
const staffClientFiles = ["src/app/staff", "src/components/staff"].flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx") && !f.startsWith("dev/"))
    .map((f) => ({ file: `${dir}/${f}`, source: readFileSync(join(dir, f), "utf8") }))
    .filter(({ source }) => /^\s*["']use client["']/.test(source)),
);

// These have their own try block around the call.
const CATCH_THEMSELVES = ["documents-card.tsx", "customer-vehicle-picker.tsx", "escalate-form.tsx"];

it("staff pages call server actions through trySave", () => {
  // Catches a direct `await action(…)`; an action handed to a helper as a function is the helper's job.
  const checked = staffClientFiles.filter(({ file }) => !CATCH_THEMSELVES.some((name) => file.endsWith(`/${name}`)));
  const bare = checked.flatMap(({ file, source }) =>
    [...source.matchAll(/import \{([^}]+)\} from "[^"]*actions?";/g)]
      .flatMap(([, names]) => names.split(",").map((n) => n.trim()))
      .filter((name) => /^\w+$/.test(name) && new RegExp(`await ${name}\\(`).test(source))
      .map((name) => `${file}: ${name}`),
  );
  expect(bare).toEqual([]);
});

it("staff forms submit with onSubmit, because React empties a <form action> even when the save failed", () => {
  const resetting = staffClientFiles.filter(({ source }) => /<form action=\{/.test(source)).map(({ file }) => file);
  expect(resetting).toEqual([]);
});
