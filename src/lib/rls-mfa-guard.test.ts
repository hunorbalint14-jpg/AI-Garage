import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// AI Scan alerts 56 / 66: with owner MFA enforced, RLS let an owner's
// password-only session read the organisation's data through the Data API.
// Since migration 20261206120000 every org / branch membership helper requires
// private.mfa_satisfied(). A later migration that redefines one of them (a new
// role, a bug fix) must keep the gate, or the hole reopens silently. This
// checks the LATEST definition of each helper across all migrations.
const GATED_HELPERS = [
  "is_org_member",
  "is_org_owner",
  "is_org_admin",
  "is_org_finance",
  "is_org_staff",
  "is_location_member",
  "has_location_permission",
];

const MIGRATIONS = join(process.cwd(), "supabase/migrations");

function latestDefinitions(): Map<string, { file: string; body: string }> {
  const latest = new Map<string, { file: string; body: string }>();
  const files = readdirSync(MIGRATIONS).filter((f) => /^\d{14}_.*\.sql$/.test(f)).sort();
  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS, file), "utf8").replace(/--[^\n]*/g, "");
    const re = /create\s+(?:or\s+replace\s+)?function\s+private\.(\w+)\s*\([^)]*\)[\s\S]*?\$(\w*)\$([\s\S]*?)\$\2\$/gi;
    for (const m of sql.matchAll(re)) latest.set(m[1], { file, body: m[3] });
  }
  return latest;
}

describe("RLS helpers require the passkey step-up", () => {
  const latest = latestDefinitions();

  it.each(GATED_HELPERS)("private.%s calls private.mfa_satisfied()", (name) => {
    const def = latest.get(name);
    expect(def, `no definition of private.${name} found`).toBeDefined();
    expect(def!.body, `${def!.file} redefines private.${name} without the MFA gate`).toMatch(
      /private\.mfa_satisfied\s*\(/,
    );
  });

  it("mfa_satisfied reads the same flag the app does and the session's step-up row", () => {
    const def = latest.get("mfa_satisfied");
    expect(def).toBeDefined();
    expect(def!.body).toContain("'owner_mfa_enforced'");
    expect(def!.body).toContain("mfa_verified_sessions");
    expect(def!.body).toMatch(/auth\.jwt\(\)\s*\)\s*->>\s*'session_id'/);
    // The roles must match mfaAppliesToRole() in src/lib/mfa.ts.
    expect(def!.body).toMatch(/role in \('owner', 'admin', 'accountant'\)/);
  });

  it("the flag the database reads is one the app registers", async () => {
    const { FEATURE_FLAGS } = await import("@/lib/feature-flags");
    expect(Object.keys(FEATURE_FLAGS)).toContain("owner_mfa_enforced");
  });
});
