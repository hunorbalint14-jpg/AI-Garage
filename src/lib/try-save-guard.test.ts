import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// A server action that rejects (the connection dropped) replaces the page with
// the error screen, and what was typed is gone (issue #998). Admin and developer
// pages are left out.
const clientFiles = ["src/app", "src/components"].flatMap((dir) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx") && !/^(admin|staff\/dev)\//.test(f))
    .map((f) => ({ file: `${dir}/${f}`, source: readFileSync(join(dir, f), "utf8") }))
    .filter(({ source }) => /^\s*["']use client["']/.test(source)),
);

// These catch the rejection themselves, most with a message about the booking.
const CATCH_THEMSELVES = [
  "documents-card.tsx", "customer-vehicle-picker.tsx", "escalate-form.tsx", "slot-picker.tsx", "address-input.tsx",
  "booking-widget-form.tsx", "booking-request-form.tsx", "booking-card.tsx", "next-up-hero.tsx", "confirm-buttons.tsx",
  "exit-impersonation-button.tsx", // developer tool, nothing typed
];

it("pages call server actions through trySave", () => {
  // Catches a direct `await action(…)`; an action handed to a helper as a function is the helper's job.
  const checked = clientFiles.filter(({ file }) => !CATCH_THEMSELVES.some((name) => file.endsWith(`/${name}`)));
  const bare = checked.flatMap(({ file, source }) =>
    [...source.matchAll(/import \{([^}]+)\} from "[^"]*actions?";/g)]
      .flatMap(([, names]) => names.split(",").map((n) => n.trim()))
      .filter((name) => /^\w+$/.test(name) && new RegExp(`await ${name}\\(`).test(source))
      .map((name) => `${file}: ${name}`),
  );
  expect(bare).toEqual([]);
});

it("forms submit with onSubmit, because React empties a <form action> even when the save failed", () => {
  const resetting = clientFiles.filter(({ source }) => /<form action=\{/.test(source)).map(({ file }) => file);
  expect(resetting).toEqual([]);
});
