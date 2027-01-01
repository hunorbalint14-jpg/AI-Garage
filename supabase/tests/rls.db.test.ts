/*
 * Row-level security, exercised against a real Postgres (local Supabase).
 *
 *   supabase start && supabase db reset && npm run help:seed
 *   npm run test:db
 *
 * The unit suite only reads migration source (rls-read-only-guard). This signs
 * in as real users through the Data API, exactly as an attacker with a valid
 * session could, and checks what comes back:
 *   - a garage's staff never see another organisation's rows,
 *   - API roles (anon, authenticated) can't insert, update or delete anything,
 *   - customers see only their own records,
 *   - the owner MFA flag closes org-wide reads until the session steps up.
 *
 * Fixtures for the second tenant (green-auto, from supabase/seed.sql) are
 * created with the service role and removed afterwards.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureDefaultTasksEverywhere } from "@/lib/automation-defaults";
import { DUE_TASK_COLUMNS } from "@/lib/cron/schedule";
import { bankInspectionFindings } from "@/lib/deferred-work";
import { fetchPeriodMargin } from "@/lib/margin-data";
import { e164 } from "@/lib/phone";
import { claimOwnerlessVehicle } from "@/lib/vehicle-owner";

function loadEnv() {
  const p = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, "utf-8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv();

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

// Hard guard, same as scripts/seed-demo.ts: this creates and deletes users.
const host = (() => {
  try {
    return new URL(URL_).hostname;
  } catch {
    return "";
  }
})();
if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
  throw new Error(`rls.db.test refuses to run against non-local Supabase (${host || "unset"}).`);
}

const PASSWORD = "DemoPassw0rd!";
const SMITH_OWNER = "owner@smith-motors.demo";
const SMITH_CUSTOMER = "demo.customer@smith-motors.demo";
const GREEN_OWNER = "rls-owner@green-auto.test";
const GREEN_CUSTOMER_EMAIL = "rls-customer@green-auto.test";

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(URL_, SERVICE, opts);
const anon = createClient(URL_, ANON, opts);

async function signedIn(email: string): Promise<SupabaseClient> {
  const c = createClient(URL_, ANON, opts);
  const { error } = await c.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign-in ${email}: ${error.message}`);
  return c;
}

let smithOrg = "";
let greenOrg = "";
let greenLocation = "";
let greenOwnerId = "";
let greenCustomerId = "";
let smithCustomerId = "";
let smithOwner: SupabaseClient;
let greenOwner: SupabaseClient;
let smithCustomer: SupabaseClient;

// Every table/view PostgREST exposes, read from its OpenAPI document.
let exposed: Record<string, { properties?: Record<string, unknown> }> = {};

beforeAll(async () => {
  const orgs = await admin.from("organizations").select("id, slug").in("slug", ["smith-motors", "green-auto"]);
  smithOrg = orgs.data!.find((o) => o.slug === "smith-motors")!.id;
  greenOrg = orgs.data!.find((o) => o.slug === "green-auto")!.id;
  if (!smithOrg || !greenOrg) throw new Error("Run supabase db reset + npm run help:seed first.");
  const loc = await admin.from("locations").select("id").eq("organization_id", greenOrg).limit(1).single();
  greenLocation = loc.data!.id;

  // green-auto owner (idempotent across runs).
  const list = await admin.auth.admin.listUsers({ perPage: 1000 });
  const existing = list.data.users.find((u) => u.email === GREEN_OWNER);
  if (existing) {
    greenOwnerId = existing.id;
  } else {
    const created = await admin.auth.admin.createUser({ email: GREEN_OWNER, password: PASSWORD, email_confirm: true });
    if (created.error) throw created.error;
    greenOwnerId = created.data.user.id;
  }
  await admin.from("org_users").upsert({ user_id: greenOwnerId, organization_id: greenOrg, role: "owner" }, { onConflict: "user_id,organization_id" });

  // A green-auto customer + vehicle that smith-motors must never see.
  await admin.from("customers").delete().eq("organization_id", greenOrg).eq("email", GREEN_CUSTOMER_EMAIL);
  const cust = await admin
    .from("customers")
    .insert({ organization_id: greenOrg, preferred_location_id: greenLocation, full_name: "Gina Green", email: GREEN_CUSTOMER_EMAIL })
    .select("id")
    .single();
  if (cust.error) throw cust.error;
  greenCustomerId = cust.data.id;
  const veh = await admin
    .from("vehicles")
    .insert({ organization_id: greenOrg, location_id: greenLocation, customer_id: greenCustomerId, registration: "GR33 NAA" });
  if (veh.error) throw veh.error;

  const sc = await admin.from("customers").select("id").eq("organization_id", smithOrg).eq("email", SMITH_CUSTOMER).single();
  smithCustomerId = sc.data!.id;

  smithOwner = await signedIn(SMITH_OWNER);
  greenOwner = await signedIn(GREEN_OWNER);
  smithCustomer = await signedIn(SMITH_CUSTOMER);

  const res = await fetch(`${URL_}/rest/v1/`, { headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}` } });
  exposed = (await res.json()).definitions ?? {};
});

afterAll(async () => {
  await admin.from("feature_flags").update({ enabled: false }).eq("key", "owner_mfa_enforced");
  if (greenCustomerId) {
    await admin.from("vehicles").delete().eq("customer_id", greenCustomerId);
    await admin.from("customers").delete().eq("id", greenCustomerId);
  }
});

// Tables whose rows name their tenant: by organization_id, or (operational
// tables such as bays and services) only by location_id.
function scopedTables(): { table: string; by: "organization_id" | "location_id" }[] {
  return Object.entries(exposed)
    .filter(([, def]) => def.properties && ("organization_id" in def.properties || "location_id" in def.properties))
    .map(([table, def]) => ({
      table,
      by: "organization_id" in def.properties! ? ("organization_id" as const) : ("location_id" as const),
    }))
    .sort((a, b) => a.table.localeCompare(b.table));
}

async function locationIds(orgId: string): Promise<string[]> {
  const { data } = await admin.from("locations").select("id").eq("organization_id", orgId);
  return (data ?? []).map((r) => r.id as string);
}

describe("tenant isolation (staff)", () => {
  it("smith-motors owner sees smith customers but not green-auto's", async () => {
    const { data, error } = await smithOwner.from("customers").select("id, organization_id");
    expect(error).toBeNull();
    expect(data!.some((r) => r.id === smithCustomerId)).toBe(true);
    expect(data!.filter((r) => r.organization_id !== smithOrg)).toEqual([]);
  });

  it("green-auto owner sees its own customer and nothing of smith-motors", async () => {
    const { data } = await greenOwner.from("customers").select("id, organization_id");
    expect(data!.some((r) => r.id === greenCustomerId)).toBe(true);
    expect(data!.filter((r) => r.organization_id !== greenOrg)).toEqual([]);
  });

  it("no tenant-scoped table or view leaks the other organisation's rows", async () => {
    const tables = scopedTables();
    expect(tables.length).toBeGreaterThan(30);
    const locs = { [smithOrg]: await locationIds(smithOrg), [greenOrg]: await locationIds(greenOrg) };
    const leaks: string[] = [];
    for (const { table, by } of tables) {
      for (const [client, who, other] of [
        [smithOwner, "smith", greenOrg],
        [greenOwner, "green", smithOrg],
      ] as const) {
        const q = client.from(table).select(by).limit(1);
        const { data, error } = await (by === "organization_id" ? q.eq(by, other) : q.in(by, locs[other]));
        if (!error && data && data.length > 0) leaks.push(`${table} (as ${who} owner)`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("job documents are visible to their own garage only", async () => {
    const job = await admin.from("jobs").insert({ location_id: greenLocation, customer_id: greenCustomerId }).select("id").single();
    if (job.error) throw job.error;
    try {
      const doc = await admin
        .from("job_documents")
        .insert({ job_id: job.data.id, location_id: greenLocation, storage_path: `rls-test/${job.data.id}.pdf`, filename: "a.pdf", size_bytes: 1, status: "ready" })
        .select("id, organization_id")
        .single();
      if (doc.error) throw doc.error;
      expect(doc.data.organization_id).toBe(greenOrg);
      const seenBy = async (c: SupabaseClient) =>
        ((await c.from("job_documents").select("id").eq("id", doc.data.id)).data ?? []).length;
      expect(await seenBy(greenOwner)).toBe(1);
      expect(await seenBy(smithOwner)).toBe(0);
      expect(await seenBy(smithCustomer)).toBe(0);
      expect(await seenBy(anon)).toBe(0);
    } finally {
      await admin.from("jobs").delete().eq("id", job.data.id);
    }
  });

  it("platform-wide views return nothing to a garage owner", async () => {
    for (const view of ["platform_org_overview", "platform_tenant_health", "platform_admins"]) {
      if (!(view in exposed)) continue;
      const { data } = await smithOwner.from(view).select("*").limit(1);
      expect(data ?? [], view).toEqual([]);
    }
  });
});

describe("customers", () => {
  it("a customer sees only their own customer record", async () => {
    const { data } = await smithCustomer.from("customers").select("id");
    expect((data ?? []).map((r) => r.id)).toEqual(data && data.length ? [smithCustomerId] : []);
  });

  it("a customer cannot read other customers' vehicles", async () => {
    const { data } = await smithCustomer.from("vehicles").select("customer_id");
    expect((data ?? []).filter((r) => r.customer_id !== smithCustomerId)).toEqual([]);
  });

  it("anonymous callers read no customer data", async () => {
    for (const t of ["customers", "vehicles", "invoices", "jobs", "bookings", "quotes"]) {
      const { data } = await anon.from(t).select("*").limit(1);
      expect(data ?? [], t).toEqual([]);
    }
  });
});

describe("API roles are read-only (migration 20261205120000)", () => {
  it("authenticated staff cannot insert into any exposed table", async () => {
    const writable: string[] = [];
    for (const t of Object.keys(exposed)) {
      const { error } = await smithOwner.from(t).insert({});
      // 42501 = RLS/privilege refusal; 55000 = a view that isn't insertable.
      // Anything else (success, or a NOT NULL error raised after the RLS check
      // passed) means the write got through RLS.
      if (!error || !["42501", "55000"].includes(error.code)) writable.push(`${t}: ${error?.code ?? "inserted"} ${error?.message ?? ""}`.trim());
    }
    expect(writable).toEqual([]);
  });

  it("authenticated staff cannot update their own org's customer", async () => {
    const { data } = await smithOwner.from("customers").update({ full_name: "Pwned" }).eq("id", smithCustomerId).select("id");
    expect(data ?? []).toEqual([]);
    const check = await admin.from("customers").select("full_name").eq("id", smithCustomerId).single();
    expect(check.data!.full_name).not.toBe("Pwned");
  });

  it("authenticated staff cannot delete their own org's rows", async () => {
    const before = await admin.from("vehicles").select("id", { count: "exact", head: true }).eq("organization_id", smithOrg);
    const { data } = await smithOwner.from("vehicles").delete().eq("organization_id", smithOrg).select("id");
    expect(data ?? []).toEqual([]);
    const after = await admin.from("vehicles").select("id", { count: "exact", head: true }).eq("organization_id", smithOrg);
    expect(after.count).toBe(before.count);
  });

  it("a customer cannot edit their own record through the Data API", async () => {
    const { data } = await smithCustomer.from("customers").update({ full_name: "Self edit" }).eq("id", smithCustomerId).select("id");
    expect(data ?? []).toEqual([]);
  });
});

describe("owner MFA enforcement reaches RLS (migration 20261206120000)", () => {
  it("with the flag on, an owner without a passkey step-up reads no org data", async () => {
    await admin.from("feature_flags").update({ enabled: true }).eq("key", "owner_mfa_enforced");
    try {
      const fresh = await signedIn(SMITH_OWNER);
      const { data } = await fresh.from("customers").select("id").limit(5);
      expect(data ?? []).toEqual([]);
    } finally {
      await admin.from("feature_flags").update({ enabled: false }).eq("key", "owner_mfa_enforced");
    }
  });

  it("with the flag off, the same owner reads normally", async () => {
    const fresh = await signedIn(SMITH_OWNER);
    const { data } = await fresh.from("customers").select("id").limit(5);
    expect((data ?? []).length).toBeGreaterThan(0);
  });
});

describe("monthly AI usage (migration 20261224000000)", () => {
  it("adds up one garage's month", async () => {
    const [locationId] = await locationIds(smithOrg);
    const spend = async () => {
      const { data, error } = await admin.rpc("ai_spend_this_month", { p_organization_id: smithOrg });
      expect(error).toBeNull();
      return Number((data as { feature: string; pence: number }[]).find((r) => r.feature === "rls_test")?.pence ?? 0);
    };
    const row = { location_id: locationId, feature: "rls_test", model: "test" };
    try {
      const { error } = await admin.from("ai_usage_events").insert([
        { ...row, cost_pence: 1.5, created_at: new Date().toISOString() },
        { ...row, cost_pence: 2, created_at: new Date().toISOString() },
        { ...row, cost_pence: 100, created_at: new Date(Date.now() - 32 * 86_400_000).toISOString() },
      ]);
      expect(error).toBeNull();
      expect(await spend()).toBe(3.5);
      const other = await admin.rpc("ai_spend_this_month", { p_organization_id: greenOrg });
      expect((other.data as { feature: string }[]).some((r) => r.feature === "rls_test")).toBe(false);
    } finally {
      await admin.from("ai_usage_events").delete().eq("feature", "rls_test");
    }

    const count = await admin.rpc("receptionist_conversations_this_month", { p_organization_id: smithOrg });
    expect(count.data).toEqual(expect.any(Number));
  });
});

describe("prepaid AI top-ups (migration 20261224010000)", () => {
  it("adds up the balance, takes a payment once, and lets only the garage's own owner read it", async () => {
    const lastMonth = new Date(Date.now() - 32 * 86_400_000).toISOString();
    const row = { organization_id: smithOrg, kind: "ai" };
    try {
      const { error } = await admin.from("ai_topups").insert([
        { ...row, amount: 200, stripe_ref: "rls_test", created_at: lastMonth },
        { ...row, amount: -30, stripe_ref: null, created_at: lastMonth },
        { ...row, amount: -20.5, stripe_ref: null, created_at: new Date().toISOString() },
      ]);
      expect(error).toBeNull();
      const { data } = await admin.rpc("ai_topup_balances", { p_organization_id: smithOrg });
      expect(data).toEqual([{ kind: "ai", balance: 149.5, used_this_month: 20.5 }]);

      const again = await admin.from("ai_topups").insert({ ...row, amount: 200, stripe_ref: "rls_test" });
      expect(again.error?.code).toBe("23505");

      expect((await smithOwner.from("ai_topups").select("id")).data).toHaveLength(3);
      expect((await anon.from("ai_topups").select("id")).data ?? []).toEqual([]);
      expect((await smithOwner.from("ai_topups").insert({ ...row, amount: 999 })).error).not.toBeNull();

      const refund = await admin.from("ai_topups").insert({ ...row, amount: -200, stripe_ref: "refund:rls_test" });
      expect(refund.error).toBeNull();
      const after = await admin.rpc("ai_topup_balances", { p_organization_id: smithOrg });
      expect(after.data).toEqual([{ kind: "ai", balance: -50.5, used_this_month: 20.5 }]);
    } finally {
      await admin.from("ai_topups").delete().eq("organization_id", smithOrg);
    }
  });
});

describe("monthly texts (migration 20270102090000)", () => {
  it("never goes past the limit when many are sent at once, says so once, and only the garage can read it", async () => {
    const use = (count: number) =>
      admin.rpc("use_texts", { p_organization_id: smithOrg, p_count: count, p_limit: 10 }).then((r) => r.data as string);
    await admin.from("text_usage").delete().eq("organization_id", smithOrg);
    try {
      const answers = await Promise.all(Array.from({ length: 14 }, () => use(1)));
      expect(answers.filter((a) => a === "ok")).toHaveLength(10);
      expect(answers.filter((a) => a === "first_refusal")).toHaveLength(1);
      expect(answers.filter((a) => a === "refused")).toHaveLength(3);

      expect(await use(-2)).toBe("ok");
      expect(await use(3)).toBe("refused");
      expect(await use(2)).toBe("ok");

      expect((await smithOwner.from("text_usage").select("used")).data).toEqual([{ used: 10 }]);
      expect((await anon.from("text_usage").select("used")).data ?? []).toEqual([]);
      expect((await smithOwner.rpc("use_texts", { p_organization_id: smithOrg, p_count: -5, p_limit: 0 })).error).not.toBeNull();
    } finally {
      await admin.from("text_usage").delete().eq("organization_id", smithOrg);
    }
  });
});

describe("cars without an owner (migration 20261227130000)", () => {
  const reg = "PP33 BUY";
  const today = new Date().toISOString().slice(0, 10);

  it("are visible to the garage's staff only, reach no reminder or attention list, and go to one customer once claimed", async () => {
    const ins = await admin
      .from("vehicles")
      .insert({ organization_id: greenOrg, location_id: greenLocation, registration: reg, mot_expiry: today })
      .select("id, customer_id")
      .single();
    expect(ins.error).toBeNull();
    const id = ins.data!.id as string;
    try {
      expect(ins.data!.customer_id).toBeNull();
      const seenBy = async (c: SupabaseClient) => ((await c.from("vehicles").select("id").eq("id", id)).data ?? []).length;
      expect(await seenBy(greenOwner)).toBe(1);
      expect(await seenBy(smithOwner)).toBe(0);
      expect(await seenBy(smithCustomer)).toBe(0);
      expect(await seenBy(anon)).toBe(0);

      // The join every reminder, digest and tyre-care query uses.
      const remindable = async () =>
        (await admin.from("vehicles").select("id, customer:customers!inner(id)").eq("id", id)).data!.length;
      const attention = async () => {
        const now = new Date().toISOString();
        const { data, error } = await admin.rpc("dashboard_stats_v2", {
          p_location_id: greenLocation,
          p_now: now,
          p_today_start: now,
          p_today_end: now,
          p_week_start: now,
          p_week_end: now,
          p_due_cutoff: today,
          p_quote_cutoff: now,
          p_month_start: now,
          p_eight_weeks_ago: now,
        });
        expect(error).toBeNull();
        return (data.attention_vehicles as { id: string }[]).filter((v) => v.id === id).length;
      };
      expect(await remindable()).toBe(0);
      expect(await attention()).toBe(0);

      const claim = (customerId: string, organizationId = greenOrg) =>
        claimOwnerlessVehicle(admin as never, { organizationId, registration: reg, customerId, details: { make: "FORD", mot_expiry: null } });
      expect(await claim(smithCustomerId, smithOrg)).toBeNull();
      expect(await claim(greenCustomerId)).toBe(id);
      const owned = await admin.from("vehicles").select("customer_id, make, mot_expiry").eq("id", id).single();
      expect(owned.data).toEqual({ customer_id: greenCustomerId, make: "FORD", mot_expiry: today });
      expect(await claim(greenCustomerId)).toBeNull();
      expect(await remindable()).toBe(1);
      expect(await attention()).toBe(1);
    } finally {
      await admin.from("vehicles").delete().eq("id", id);
    }
  });

  it("a pre-purchase inspection's repairs are never banked for follow-up", async () => {
    const job = await admin.from("jobs").insert({ location_id: greenLocation, customer_id: greenCustomerId }).select("id").single();
    if (job.error) throw job.error;
    try {
      const inspection = await admin
        .from("inspections")
        .insert({ location_id: greenLocation, job_id: job.data.id, pre_purchase: true })
        .select("id")
        .single();
      if (inspection.error) throw inspection.error;
      const item = await admin
        .from("inspection_items")
        .insert({ inspection_id: inspection.data.id, section: "Brakes", label: "Front pads", rag: "red", sort_order: 1 });
      expect(item.error).toBeNull();
      expect(await bankInspectionFindings(admin as never, inspection.data.id)).toBe(0);

      // The same findings on a health check are banked.
      await admin.from("inspections").update({ pre_purchase: false }).eq("id", inspection.data.id);
      expect(await bankInspectionFindings(admin as never, inspection.data.id)).toBe(1);
    } finally {
      await admin.from("deferred_work").delete().eq("job_id", job.data.id);
      await admin.from("jobs").delete().eq("id", job.data.id);
    }
  });
});

describe("payments and invoices at the same moment", () => {
  const today = new Date().toISOString().slice(0, 10);
  const invoice = (n: string, over: object = {}) => ({
    location_id: greenLocation,
    customer_id: greenCustomerId,
    invoice_number: `RACE-${n}-${Date.now()}`,
    status: "sent",
    subtotal: 100,
    vat_rate: 0,
    vat_amount: 0,
    total: 100,
    issued_at: `2026-01-0${n}`,
    due_at: today,
    ...over,
  });
  const pay = (over: object = {}) =>
    admin.rpc("apply_account_payment", {
      p_organization_id: greenOrg,
      p_customer_id: greenCustomerId,
      p_location_id: greenLocation,
      p_amount: 100,
      p_method: "card",
      ...over,
    });

  it("spreads payments oldest first without covering an invoice twice", async () => {
    const made = await admin.from("invoices").insert([invoice("1"), invoice("2"), invoice("3", { status: "draft" })]).select("id, issued_at");
    if (made.error) throw made.error;
    const ids = made.data.sort((a, b) => a.issued_at.localeCompare(b.issued_at)).map((i) => i.id);
    try {
      // Another garage's id can't settle these.
      const foreign = await pay({ p_organization_id: smithOrg, p_location_id: (await locationIds(smithOrg))[0] });
      expect(foreign.data).toMatchObject([{ unallocated: 100, allocation_ids: [] }]);

      const paid = await Promise.all(Array.from({ length: 5 }, () => pay({ p_amount: 50 })));
      expect(paid.map((p) => p.error)).toEqual([null, null, null, null, null]);
      expect(paid.reduce((sum, p) => sum + Number(p.data[0].unallocated), 0)).toBe(50);
      const after = await admin.from("invoices").select("id, status, amount_paid, paid_at").in("id", ids).order("issued_at");
      expect(after.data).toMatchObject([
        { status: "paid", amount_paid: 100, paid_at: expect.any(String) },
        { status: "paid", amount_paid: 100, paid_at: expect.any(String) },
        { status: "draft", amount_paid: 0 },
      ]);
      const allocations = await admin.from("payment_allocations").select("amount").in("invoice_id", ids);
      expect(allocations.data!.reduce((sum, a) => sum + Number(a.amount), 0)).toBe(200);

      // A named invoice takes the money even as a draft, and stays one when part-paid.
      expect((await pay({ p_amount: 30, p_invoice_id: ids[2] })).data).toMatchObject([{ unallocated: 0 }]);
      const draft = await admin.from("invoices").select("status, amount_paid").eq("id", ids[2]).single();
      expect(draft.data).toEqual({ status: "draft", amount_paid: 30 });
    } finally {
      await admin.from("payments").delete().eq("customer_id", greenCustomerId);
      await admin.from("invoices").delete().in("id", ids);
    }
  });

  it("one job can only have one invoice", async () => {
    const job = await admin.from("jobs").insert({ location_id: greenLocation, customer_id: greenCustomerId }).select("id").single();
    if (job.error) throw job.error;
    try {
      const both = await Promise.all(["1", "2"].map((n) => admin.from("invoices").insert(invoice(n, { job_id: job.data.id }))));
      expect(both.map((r) => r.error?.code).sort()).toEqual(["23505", undefined]);
    } finally {
      await admin.from("invoices").delete().eq("job_id", job.data.id);
      await admin.from("jobs").delete().eq("id", job.data.id);
    }
  });
});

describe("customer_totals and user_id_by_email", () => {
  it("adds up one garage's invoices and only the branches asked for", async () => {
    const at = "2026-02-03T10:00:00+00:00";
    const inv = (n: number, status: string, total: number, amount_paid: number) => ({
      location_id: greenLocation, customer_id: greenCustomerId, invoice_number: `TOT-${n}-${Date.now()}`, status,
      subtotal: total, vat_rate: 0, vat_amount: 0, total, amount_paid, issued_at: "2026-01-01", due_at: "2026-02-01",
      paid_at: status === "paid" ? at : null,
    });
    const before = (await admin.rpc("customer_totals", { p_organization_id: greenOrg, p_location_ids: [greenLocation] })).data[greenCustomerId];
    const invoices = await admin.from("invoices").insert([inv(1, "sent", 100, 30), inv(2, "sent", 50, 60), inv(3, "paid", 80, 80), inv(4, "draft", 999, 0)]).select("id");
    if (invoices.error) throw invoices.error;
    const later = "2099-02-03T10:00:00+00:00";
    const visit = { location_id: greenLocation, customer_id: greenCustomerId };
    const jobs = await admin
      .from("jobs")
      .insert([{ ...visit, status: "complete", completed_at: at }, { ...visit, status: "invoiced", completed_at: later }, { ...visit, status: "open", completed_at: null }])
      .select("id");
    if (jobs.error) throw jobs.error;
    try {
      const totals = await admin.rpc("customer_totals", { p_organization_id: greenOrg, p_location_ids: [greenLocation] });
      expect(totals.error).toBeNull();
      const now = totals.data[greenCustomerId];
      expect(now.balance - (before?.balance ?? 0)).toBeCloseTo(70);
      expect(now.spent - (before?.spent ?? 0)).toBeCloseTo(80);
      expect(now.visits - (before?.visits ?? 0)).toBe(2);
      expect(now.last_paid >= at && now.last_job === later).toBe(true);
      expect(totals.data).not.toHaveProperty(smithCustomerId);
      const noBranch = await admin.rpc("customer_totals", { p_organization_id: greenOrg, p_location_ids: [] });
      expect(noBranch.data[greenCustomerId]).toMatchObject({ visits: 0, last_job: null });
    } finally {
      await admin.from("invoices").delete().in("id", invoices.data.map((i) => i.id));
      await admin.from("jobs").delete().in("id", jobs.data.map((j) => j.id));
    }
  });

  it("counts only what is still to pay on sent invoices as owed", async () => {
    const inv = (n: number, status: string, amount_paid: number, due_at: string) => ({
      location_id: greenLocation, customer_id: greenCustomerId, invoice_number: `OWE-${n}-${Date.now()}`, status,
      subtotal: 100, vat_rate: 0, vat_amount: 0, total: 100, amount_paid, issued_at: "2026-01-01", due_at,
    });
    const past = "2026-02-01";
    const future = "2099-01-01";
    const stats = () =>
      Promise.all([
        admin.rpc("revenue_stats", { p_location_id: greenLocation }).single<{ outstanding: number; overdue: number }>(),
        admin.rpc("revenue_stats_org", { p_organization_id: greenOrg }).single<{ outstanding: number; overdue: number }>(),
      ]).then((rs) => rs.map((r) => [r.data!.outstanding, r.data!.overdue]));
    const before = await stats();
    const made = await admin
      .from("invoices")
      .insert([
        inv(1, "sent", 30, past), inv(2, "sent", 60, future),
        inv(3, "refunded", 0, past), inv(4, "part_refunded", 0, future), inv(5, "draft", 0, future),
      ])
      .select("id");
    if (made.error) throw made.error;
    try {
      const after = await stats();
      expect(after.map((r, i) => r.map((n, j) => n - before[i][j]))).toEqual([[110, 70], [110, 70]]);
    } finally {
      await admin.from("invoices").delete().in("id", made.data.map((i) => i.id));
    }
  });

  it("lists every car due on the dashboard, not only the first 20", async () => {
    const now = new Date().toISOString();
    const listed = async () => {
      const { data, error } = await admin.rpc("dashboard_stats_v2", {
        p_location_id: greenLocation, p_now: now, p_today_start: now, p_today_end: now, p_week_start: now, p_week_end: now,
        p_due_cutoff: now, p_quote_cutoff: now, p_month_start: now, p_eight_weeks_ago: now,
      });
      expect(error).toBeNull();
      return data.attention_vehicles.length;
    };
    const before = await listed();
    const cars = await admin
      .from("vehicles")
      .insert(Array.from({ length: 25 }, (_, i) => ({
        organization_id: greenOrg, location_id: greenLocation, customer_id: greenCustomerId, registration: `DUE${i}`, mot_expiry: "2026-01-01",
      })))
      .select("id");
    if (cars.error) throw cars.error;
    try {
      expect(await listed()).toBe(before + 25);
    } finally {
      await admin.from("vehicles").delete().in("id", cars.data.map((c) => c.id));
    }
  });

  it("counts the part of a refunded invoice the garage keeps as revenue", async () => {
    const now = new Date();
    const inv = (n: number, status: string, paid_at: string) => ({
      location_id: greenLocation, customer_id: greenCustomerId, invoice_number: `REF-${n}-${Date.now()}`, status,
      subtotal: 100, vat_rate: 20, vat_amount: 20, total: 120, issued_at: paid_at, due_at: paid_at, paid_at,
    });
    type Stats = { revenue_this_month: number; total_paid: number; paid_count: number; monthly_revenue: { revenue: number }[] };
    const read = async () => {
      const [branch, org, dash, totals] = await Promise.all([
        admin.rpc("revenue_stats", { p_location_id: greenLocation }).single<Stats>(),
        admin.rpc("revenue_stats_org", { p_organization_id: greenOrg }).single<Stats>(),
        admin.rpc("dashboard_stats_v2", {
          p_location_id: greenLocation, p_now: now, p_today_start: now, p_today_end: now, p_week_start: new Date(+now - 3_600_000),
          p_week_end: new Date(+now + 3_600_000), p_due_cutoff: now, p_quote_cutoff: now, p_month_start: now, p_eight_weeks_ago: now, p_include_owner: true,
        }),
        admin.rpc("customer_totals", { p_organization_id: greenOrg, p_location_ids: [greenLocation] }),
      ]);
      const month = (s: Stats) => [s.revenue_this_month, s.total_paid, s.paid_count, s.monthly_revenue.at(-2)!.revenue];
      const week = Object.values(dash.data.week_revenue_by_day as Record<string, number>).reduce((a, b) => a + b, 0);
      return [...month(branch.data!), ...month(org.data!), dash.data.finance.revenue_month, week, totals.data[greenCustomerId]?.spent ?? 0];
    };
    const before = await read();
    const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)).toISOString();
    const job = await admin.from("jobs").insert({ location_id: greenLocation, customer_id: greenCustomerId, status: "invoiced" }).select("id").single();
    if (job.error) throw job.error;
    const made = await admin
      .from("invoices")
      .insert([{ ...inv(1, "part_refunded", now.toISOString()), job_id: job.data.id }, { ...inv(2, "refunded", lastMonth), job_id: null }])
      .select("id");
    if (made.error) throw made.error;
    const credit = (i: number, total: number) => ({
      location_id: greenLocation, invoice_id: made.data[i].id, subtotal: total / 1.2, vat_amount: total - total / 1.2, total,
    });
    const line = await admin.from("job_items").insert({ job_id: job.data.id, description: "Labour", type: "labour", quantity: 1, unit_price: 100 });
    const credits = await admin.from("credit_notes").insert([credit(0, 12), credit(1, 120)]).select("id");
    try {
      expect(credits.error ?? line.error).toBeNull();
      const margin = await fetchPeriodMargin(admin, {
        scopeColumn: "location_id", scopeValue: greenLocation, labourCostRate: null,
        fromIso: now.toISOString(), toIso: new Date(+now + 1).toISOString(),
      });
      expect(margin).toMatchObject({ jobs: 1, sell: 90 });
      const after = await read();
      // This month: £120 in, £12 back, and £120 back for last month's invoice, which stays in last month.
      const revenue = [-12, 108, 1, 120];
      expect(after.map((n, i) => n - before[i])).toEqual([...revenue, ...revenue, -12, -12, 108]);
    } finally {
      await admin.from("credit_notes").delete().in("invoice_id", made.data.map((i) => i.id));
      await admin.from("invoices").delete().in("id", made.data.map((i) => i.id));
      await admin.from("jobs").delete().eq("id", job.data.id);
    }
  });

  it("reads each due task with its garage's plan", async () => {
    const { data, error } = await admin.from("scheduled_tasks").select(DUE_TASK_COLUMNS).limit(1);
    expect(error).toBeNull();
    for (const t of data as unknown as { location: { organization: object } }[]) expect(t.location.organization).toHaveProperty("tenant_plan");
  });

  it("sets up a new branch's automatic tasks, and keeps the ones a garage switched off", async () => {
    const org = (await admin.from("organizations").select("id").eq("slug", "smith-motors").single()).data!.id;
    const branch = await admin.from("locations").insert({ organization_id: org, slug: "tasks-test", name: "Tasks test" }).select("id").single();
    const id = branch.data!.id;
    try {
      await admin.from("scheduled_tasks").insert({ location_id: id, task_type: "mot_reminders", enabled: false });
      await ensureDefaultTasksEverywhere(admin);
      const { data } = await admin.from("scheduled_tasks").select("task_type, enabled").eq("location_id", id);
      expect(data).toHaveLength(9);
      expect(data!.filter((t) => !t.enabled).map((t) => t.task_type)).toEqual(["mot_reminders"]);
    } finally {
      await admin.from("locations").delete().eq("id", id);
    }
  });

  it("finds an account whatever case the email is typed in", async () => {
    const { data } = await admin.auth.admin.listUsers({ perPage: 1 });
    const user = data.users[0];
    expect((await admin.rpc("user_id_by_email", { p_email: ` ${user.email!.toUpperCase()} ` })).data).toBe(user.id);
    expect((await admin.rpc("user_id_by_email", { p_email: "nobody@nowhere.test" })).data).toBeNull();
  });
});

describe("bookings and stock at the same moment (migration 20261228140000)", () => {
  const at = "2031-03-04T10:00:00Z";
  const booking = (over: object = {}) => ({ location_id: greenLocation, scheduled_at: at, duration_minutes: 60, type: "service", ...over });
  const book = (over: object = {}, atOnce = 1) => admin.rpc("book_slot", { p_booking: booking(over), p_at_once: atOnce });
  const clear = () => admin.from("bookings").delete().eq("location_id", greenLocation).gte("scheduled_at", "2031-01-01");

  it("the last bay goes to one of five, and a moved booking needs room too", async () => {
    const bays = (await admin.from("bays").select("id").eq("location_id", greenLocation)).data!;
    const temporary = bays.length ? null : (await admin.from("bays").insert({ location_id: greenLocation, name: "Race bay" }).select("id").single()).data!.id;
    const room = bays.length || 1;
    try {
      // Leave one free.
      for (let i = 1; i < room; i++) expect((await book()).data).toEqual(expect.any(String));
      const tries = await Promise.all(Array.from({ length: 5 }, () => book()));
      expect(tries.map((t) => t.error)).toEqual([null, null, null, null, null]);
      expect(tries.filter((t) => t.data)).toHaveLength(1);

      // Columns that weren't given keep their defaults.
      const id = tries.find((t) => t.data)!.data;
      expect((await admin.from("bookings").select("status, duration_minutes").eq("id", id).single()).data).toEqual({ status: "scheduled", duration_minutes: 60 });

      // Straight after is free; half an hour later isn't.
      const next = (await book({ scheduled_at: "2031-03-04T11:00:00Z", confirmed_at: at })).data;
      expect(next).toEqual(expect.any(String));
      const move = (to: string) => admin.rpc("move_booking", { p_booking_id: next, p_at: to });
      expect((await move("2031-03-04T10:30:00Z")).data).toBe("full");
      expect((await move("2031-03-04T11:30:00Z")).data).toBe("moved");
      expect((await admin.from("bookings").select("confirmed_at").eq("id", next).single()).data).toEqual({ confirmed_at: null });
      await admin.from("bookings").update({ status: "complete" }).eq("id", next);
      expect((await move("2031-03-04T15:00:00Z")).data).toBe("closed");

      // An unpaid booking lets go of its bay after 30 minutes.
      await admin.from("bookings").update({ status: "payment_pending", created_at: "2026-01-01T00:00:00Z" }).eq("id", id);
      expect((await book()).data).toEqual(expect.any(String));
    } finally {
      await clear();
      if (temporary) await admin.from("bays").delete().eq("id", temporary);
    }
  });

  it("a visit counts the drive, not the bays", async () => {
    const visit = (time: string) => book({ scheduled_at: time, visit_postcode: "SM1 1AA", visit_travel_minutes: 30 });
    try {
      expect((await visit(at)).data).toEqual(expect.any(String));
      expect((await visit("2031-03-04T11:30:00Z")).data).toBeNull();
      expect((await visit("2031-03-04T12:00:00Z")).data).toEqual(expect.any(String));
    } finally {
      await clear();
    }
  });

  it("keeps every stock change, and never goes below zero", async () => {
    const made = await admin.from("products").insert({ location_id: greenLocation, name: "Race part", category: "parts", unit_price: 1, stock_qty: 10 }).select("id").single();
    if (made.error) throw made.error;
    const adjust = (delta: number, location = greenLocation) =>
      admin.rpc("adjust_stock", { p_product_id: made.data.id, p_location_id: location, p_delta: delta });
    try {
      await Promise.all([5, 5, 5, -2, -2, 1].map((d) => adjust(d)));
      expect((await adjust(-100)).data).toEqual([{ previous_qty: 22, new_qty: 0 }]);
      expect((await adjust(5, (await locationIds(smithOrg))[0])).data).toEqual([]);
    } finally {
      await admin.from("products").delete().eq("id", made.data.id);
    }
  });

  // Issue #791: the column and the code must read a number the same way.
  it("saves a phone number in the format the app looks for", async () => {
    const typed = ["07700 900123", "7700900123", "+44 (0)7700 900123", "00447700900123", "0161 496 0000", "+1 555 010 9999", "n/a", ""];
    const { data, error } = await admin
      .from("customers")
      .insert(typed.map((phone) => ({ organization_id: smithOrg, full_name: "Phone format", phone })))
      .select("id, phone, phone_e164");
    if (error) throw error;
    await admin.from("customers").delete().in("id", data.map((c) => c.id));
    expect(data.map((c) => c.phone_e164)).toEqual(data.map((c) => e164(c.phone)));
  });
});

// Keep this last: some local Postgres images restart on a refused function call.
describe("server-only functions", () => {
  it("can't be called by API roles", async () => {
    // The server's own calls first: a refused call can restart local Postgres.
    expect((await admin.rpc("rollup_page_views", { p_day: "2000-01-01" })).error).toBeNull();
    expect((await admin.rpc("quotes_increment_view", { p_id: smithOrg })).error).toBeNull();
    for (const fn of ["ai_spend_this_month", "receptionist_conversations_this_month", "ai_topup_balances"]) {
      expect((await smithOwner.rpc(fn, { p_organization_id: smithOrg })).error).not.toBeNull();
      expect((await anon.rpc(fn, { p_organization_id: smithOrg })).error).not.toBeNull();
    }
    const payment = { p_organization_id: smithOrg, p_customer_id: smithCustomerId, p_location_id: smithOrg, p_amount: 1, p_method: "cash" };
    expect((await smithOwner.rpc("apply_account_payment", payment)).error).not.toBeNull();
    const totals = { p_organization_id: smithOrg, p_location_ids: [] };
    expect((await smithOwner.rpc("customer_totals", totals)).error).not.toBeNull();
    expect((await smithOwner.rpc("book_slot", { p_booking: { location_id: smithOrg } })).error).not.toBeNull();
    expect((await smithOwner.rpc("move_booking", { p_booking_id: smithOrg, p_at: "2031-01-01" })).error).not.toBeNull();
    expect((await smithOwner.rpc("adjust_stock", { p_product_id: smithOrg, p_location_id: smithOrg, p_delta: 1 })).error).not.toBeNull();
    for (const client of [smithOwner, anon]) {
      expect((await client.rpc("rollup_page_views", { p_day: "2000-01-01" })).error).not.toBeNull();
      expect((await client.rpc("quotes_increment_view", { p_id: smithOrg })).error).not.toBeNull();
    }
    expect((await anon.rpc("user_id_by_email", { p_email: "owner@smith-motors.demo" })).error).not.toBeNull();
  });
});