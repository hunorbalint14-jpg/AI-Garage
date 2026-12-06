import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// requireStaffContext / getStaffContext refuse a session that still owes an MFA
// step-up (AI Scan alerts #9, #29). The opt-outs exist only for the steps a
// user must reach before step-up. Each new one widens what a password-only
// session can do, so the list is pinned here: adding a caller means adding it
// below, in review.
const ALLOWED = new Set([
  "src/app/staff/layout.tsx", // runs its own MFA redirect
  "src/app/staff/mfa/page.tsx",
  "src/app/staff/select-branch/page.tsx", // between sign-in and /staff/mfa
  "src/app/staff/active-location-actions.ts", // used by select-branch
  "src/app/api/auth/passkey/register/begin/route.ts",
  "src/app/api/auth/passkey/register/complete/route.ts",
  "src/app/api/auth/passkey/stepup/begin/route.ts",
  "src/app/api/auth/passkey/stepup/complete/route.ts",
  // A first passkey needs an emailed code while MFA is enforced (alert 72).
  "src/app/api/auth/passkey/enrolment-code/send/route.ts",
  "src/app/api/auth/passkey/enrolment-code/verify/route.ts",
]);

const ROOT = path.resolve(__dirname, "../..");
const OPT_OUT = /allowMfaPending\s*:\s*true|getStaffContextAllowingMfaPending\s*\(/;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe("MFA opt-out allowlist", () => {
  it("only the pre-step-up steps skip the MFA check", () => {
    const users = walk(path.join(ROOT, "src"))
      .map((f) => path.relative(ROOT, f).split(path.sep).join("/"))
      .filter((rel) => rel !== "src/lib/staff-context.ts")
      .filter((rel) => OPT_OUT.test(readFileSync(path.join(ROOT, rel), "utf8")));
    expect(users.sort()).toEqual([...ALLOWED].sort());
  });
});
