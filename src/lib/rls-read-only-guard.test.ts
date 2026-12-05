import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Since migration 20261205120000 the API roles (anon / authenticated / public)
// get READ-ONLY row-level security: anything they may write through RLS, a
// signed-in user can write by calling the Supabase Data API directly, skipping
// every check in our server actions (AI Scan alerts #27, #32, #44). All writes
// go through server actions on the service-role client.
//
// This guard fails if a LATER migration creates an insert/update/delete/all
// policy for an API role. If a table genuinely needs one, say why in the
// migration and add its "table.policy" here.
const READ_ONLY_SINCE = "20261205120000";
const ALLOWED: string[] = [];

const MIGRATIONS = join(process.cwd(), "supabase/migrations");

function writePoliciesFor(file: string): string[] {
  const sql = readFileSync(join(MIGRATIONS, file), "utf8").replace(/--[^\n]*/g, "");
  const found: string[] = [];
  for (const m of sql.matchAll(/create\s+policy\s+"?([\w]+)"?\s+on\s+(?:public\.)?"?(\w+)"?([\s\S]*?);/gi)) {
    const [, policy, table, body] = m;
    const cmd = (body.match(/\bfor\s+(all|insert|update|delete|select)\b/i)?.[1] ?? "all").toLowerCase();
    if (cmd === "select") continue;
    const roles = (body.match(/\bto\s+([\w\s,]+?)(?=\s+(?:using|with)\b|$)/i)?.[1] ?? "public").toLowerCase();
    const apiRole = /\b(public|anon|authenticated)\b/.test(roles);
    const denyAll = /using\s*\(\s*false\s*\)/i.test(body);
    if (apiRole && !denyAll && !ALLOWED.includes(`${table}.${policy}`)) found.push(`${file}: ${table}.${policy} (${cmd})`);
  }
  return found;
}

describe("RLS stays read-only for API roles", () => {
  it("no migration after the cut-over adds a write policy for anon/authenticated/public", () => {
    const later = readdirSync(MIGRATIONS)
      .filter((f) => /^\d{14}_.*\.sql$/.test(f) && f.slice(0, 14) > READ_ONLY_SINCE);
    expect(later.flatMap(writePoliciesFor)).toEqual([]);
  });

  it("the guard catches the real pre-cut-over write policies it exists to prevent", () => {
    // The quote "for all" policy (#44) and the customer/vehicle write policies
    // (#27) must be flagged by the same parser.
    expect(writePoliciesFor("20260630140000_unified_quotes.sql")).toContain(
      "20260630140000_unified_quotes.sql: quotes.quotes_location_members (all)",
    );
    expect(writePoliciesFor("20260614170000_org_scoped_tenancy.sql")).toEqual(
      expect.arrayContaining([
        "20260614170000_org_scoped_tenancy.sql: customers.customers_update (update)",
        "20260614170000_org_scoped_tenancy.sql: vehicles.vehicles_delete (delete)",
      ]),
    );
    // ...while ignoring read policies and deny-all service-only policies.
    expect(writePoliciesFor("20261205120000_rls_api_roles_read_only.sql")).toEqual([]);
  });
});
