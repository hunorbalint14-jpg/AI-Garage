/*
 * Demo-data seed for the user-manual screenshots.
 *
 *   npm run help:seed
 *
 * Builds a deterministic, populated tenant on the existing `smith-motors` org so
 * every section of the manual renders with real content. Idempotent (safe to
 * re-run) and HARD-GUARDED to local Supabase only — it uses the service-role key
 * and creates auth users, so it must never touch a real project.
 *
 * Each step is isolated: a column/schema mismatch logs and is skipped rather than
 * aborting the whole seed, so most of the UI still populates and the gap is
 * obvious. Tighten individual steps as the schema evolves.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEMO_TENANT_SLUG,
  DEMO_PASSWORD,
  DEMO_STAFF,
  DEMO_CUSTOMER,
} from "./demo-constants";
import { CURRENT_DPA_VERSION } from "../src/lib/dpa";

// ── env: load .env.local (tsx doesn't do this for us) ────────────────────────
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function loadEnv(file: string) {
  const p = path.join(REPO, file);
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, "utf-8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
}
loadEnv(".env.local");
loadEnv(".env");

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

// ── prod guard — refuse anything that isn't obviously local ──────────────────
function assertLocal(url: string) {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error(`Bad NEXT_PUBLIC_SUPABASE_URL: ${JSON.stringify(url)}`);
  }
  const local =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith("localtest.me");
  if (!local) {
    throw new Error(
      `Refusing to seed: ${host} is not local. This script only runs against a local Supabase (localhost/127.0.0.1). Set NEXT_PUBLIC_SUPABASE_URL to your local instance.`,
    );
  }
}

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (check .env.local).");
  process.exit(1);
}
assertLocal(SUPABASE_URL);

const db: SupabaseClient = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

// ── tiny helpers ─────────────────────────────────────────────────────────────
const daysFromNow = (n: number) => new Date(Date.now() + n * 86_400_000);
const atHour = (days: number, hour: number, minute = 0) => {
  const d = daysFromNow(days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
let okCount = 0;
let failCount = 0;

async function step<T>(name: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    const r = await fn();
    okCount++;
    console.log(`  ✓ ${name}`);
    return r;
  } catch (err) {
    failCount++;
    console.warn(`  ✗ ${name}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** Throw on a Supabase error (or empty result) so `step` catches it. */
function must<T>(res: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (res.error) throw new Error(res.error.message);
  if (res.data == null) throw new Error("no rows returned");
  return res.data as NonNullable<T>;
}

async function findOrCreateAuthUser(email: string, fullName: string): Promise<string> {
  // Page through existing users (local instances are tiny) to stay idempotent.
  const { data, error } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) throw new Error(error.message);
  const existing = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (existing) return existing.id;
  const created = await db.auth.admin.createUser({
    email,
    password: DEMO_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (created.error) throw new Error(created.error.message);
  const id = created.data.user.id;
  // GoTrue inserts the row unconfirmed and confirms it afterwards, so the
  // private.flag_unverified_password trigger flags DEMO_PASSWORD as unverified
  // (the createUser response doesn't show it). The first sign-in link the demo
  // account redeems would then replace it with a random password. We chose this
  // password, so clear the flag; the trigger only fires on encrypted_password.
  const cleared = await db.auth.admin.updateUserById(id, {
    app_metadata: { password_unverified: null },
  });
  if (cleared.error) throw new Error(cleared.error.message);
  return id;
}

// ── main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\nSeeding demo data on '${DEMO_TENANT_SLUG}' at ${new URL(SUPABASE_URL).host}\n`);

  // Org + primary location must already exist (supabase/seed.sql).
  const org = await step("locate organization", async () =>
    must(await db.from("organizations").select("id, slug, name").eq("slug", DEMO_TENANT_SLUG).single()),
  );
  if (!org) {
    console.error("\nCould not find the org — run `supabase db seed` first. Aborting.\n");
    process.exit(1);
  }
  const orgId = org.id as string;

  const loc = await step("locate primary location", async () =>
    must(
      await db
        .from("locations")
        .select("id, slug, name")
        .eq("organization_id", orgId)
        .order("created_at", { ascending: true })
        .limit(1)
        .single(),
    ),
  );
  if (!loc) {
    console.error("\nNo location for the org. Aborting.\n");
    process.exit(1);
  }
  const locId = loc.id as string;

  // Branding + DPA acceptance (the staff portal redirects to /staff/dpa-acceptance
  // until the org's dpa_version matches CURRENT_DPA_VERSION) + the owner
  // AI-setup gate (redirects everything to /staff/onboarding until
  // ai_onboarded_at is set).
  await step("set org branding + accept DPA + AI onboarding", async () => {
    must(
      await db
        .from("organizations")
        .update({
          name: "Smith Motors",
          primary_color: "#dc2626",
          dpa_version: CURRENT_DPA_VERSION,
          dpa_accepted_at: new Date().toISOString(),
          ai_onboarded_at: new Date().toISOString(),
          // The top plan, so the manual shows each page working, not an upgrade note.
          tenant_plan: "growth",
          tenant_subscription_status: "active",
        })
        .eq("id", orgId)
        .select("id"),
    );
  });

  // A second branch so the location switcher has something to show.
  await step("second location (branch switcher)", async () => {
    const existing = await db.from("locations").select("id").eq("slug", `${DEMO_TENANT_SLUG}-eastside`).maybeSingle();
    if (existing.data) return;
    must(
      await db
        .from("locations")
        .insert({
          organization_id: orgId,
          slug: `${DEMO_TENANT_SLUG}-eastside`,
          name: "Smith Motors — Eastside",
        })
        .select("id"),
    );
  });

  // The main branch is an established garage, so it's LIVE — otherwise every
  // manual screenshot would carry a prelive banner and the reminder flows
  // couldn't be demonstrated. Eastside is deliberately left PRELIVE (#585) as
  // the "second site still being set up" example the Go-live section needs.
  await step("main branch live", async () => {
    must(
      await db
        .from("locations")
        .update({ live_at: new Date().toISOString(), first_run_cap: 25, chase_prelive_debt: false })
        .eq("id", locId)
        .select("id"),
    );
  });

  // Staff owner + customer auth users (+ memberships / customer row).
  const staffUserId = await step("staff owner auth user", () =>
    findOrCreateAuthUser(DEMO_STAFF.email, DEMO_STAFF.fullName),
  );
  if (staffUserId) {
    await step("owner org membership", async () => {
      const existing = await db.from("org_users").select("user_id").eq("user_id", staffUserId).eq("organization_id", orgId).maybeSingle();
      if (existing.data) return;
      must(await db.from("org_users").insert({ user_id: staffUserId, organization_id: orgId, role: "owner" }).select("user_id"));
    });
  }

  // A mechanic, so Team, Jobs and Bookings show someone to give work to.
  const mechanicId = await step("mechanic", async () => {
    const userId = await findOrCreateAuthUser("sam.fitter@smith-motors.demo", "Sam Fitter");
    const existing = await db.from("location_users").select("id").eq("user_id", userId).eq("location_id", locId).maybeSingle();
    if (existing.data) return userId;
    const template = must(
      await db.from("role_templates").select("id, permissions").is("organization_id", null).eq("key", "mechanic").single(),
    );
    must(
      await db
        .from("location_users")
        .insert({ user_id: userId, location_id: locId, role: "mechanic", permissions: template.permissions, template_id: template.id })
        .select("id"),
    );
    return userId;
  });

  const customerUserId = await step("customer auth user", () =>
    findOrCreateAuthUser(DEMO_CUSTOMER.email, DEMO_CUSTOMER.fullName),
  );
  let customerId: string | null = null;
  if (customerUserId) {
    customerId = await step("customer record", async () => {
      const existing = await db
        .from("customers")
        .select("id")
        .eq("organization_id", orgId)
        .eq("email", DEMO_CUSTOMER.email)
        .maybeSingle();
      if (existing.data) return existing.data.id as string;
      const row = must(
        await db
          .from("customers")
          .insert({
            organization_id: orgId,
            preferred_location_id: locId,
            user_id: customerUserId,
            full_name: DEMO_CUSTOMER.fullName,
            email: DEMO_CUSTOMER.email,
            phone: DEMO_CUSTOMER.phone,
            marketing_email_consent: true,
            marketing_sms_consent: false,
          })
          .select("id")
          .single(),
      );
      return row.id as string;
    });
  }

  // Services (id keyed by name so we can reference MOT + Full Service later).
  const SERVICES = [
    { name: "MOT Test", category: "mot", duration_minutes: 60, price: 54.85 },
    { name: "Full Service", category: "service", duration_minutes: 120, price: 189 },
    { name: "Interim Service", category: "service", duration_minutes: 75, price: 119 },
    { name: "Brake Inspection", category: "repair", duration_minutes: 45, price: 39 },
    { name: "Diagnostics", category: "repair", duration_minutes: 60, price: 59 },
  ];
  const serviceIds: Record<string, string> = {};
  await step("services catalogue", async () => {
    for (const s of SERVICES) {
      const existing = await db.from("services").select("id").eq("location_id", locId).eq("name", s.name).maybeSingle();
      if (existing.data) {
        serviceIds[s.name] = existing.data.id as string;
        continue;
      }
      const row = must(
        await db.from("services").insert({ location_id: locId, active: true, ...s }).select("id").single(),
      );
      serviceIds[s.name] = row.id as string;
    }
  });

  // Bays.
  await step("workshop bays", async () => {
    const names = ["Bay 1", "Bay 2", "MOT Bay"];
    for (let i = 0; i < names.length; i++) {
      const existing = await db.from("bays").select("id").eq("location_id", locId).eq("name", names[i]).maybeSingle();
      if (existing.data) continue;
      must(await db.from("bays").insert({ location_id: locId, name: names[i], sort_order: i }).select("id"));
    }
  });

  // Products (parts inventory).
  await step("parts inventory", async () => {
    const products = [
      { name: "Oil filter", category: "Filters", sku: "OF-100", unit_price: 12.5, cost_price: 5.2, stock_qty: 24, reorder_at: 6 },
      { name: "Brake pads (front)", category: "Brakes", sku: "BP-220", unit_price: 48, cost_price: 22, stock_qty: 4, reorder_at: 6 },
      { name: "Wiper blade", category: "Consumables", sku: "WB-019", unit_price: 9.99, cost_price: 3.1, stock_qty: 40, reorder_at: 10 },
    ];
    for (const p of products) {
      const existing = await db.from("products").select("id").eq("location_id", locId).eq("name", p.name).maybeSingle();
      if (existing.data) continue;
      must(await db.from("products").insert({ location_id: locId, active: true, ...p }).select("id"));
    }
  });

  if (!customerId) {
    console.log("\nNo customer record — skipping customer-scoped data.\n");
    return summary();
  }

  // Vehicles with a spread of MOT/service/tax states (green / amber / red).
  const vehicleIds: string[] = [];
  await step("customer vehicles", async () => {
    const vehicles = [
      {
        registration: "AB19 CDE", make: "Volkswagen", model: "Golf", year: 2019,
        mot_expiry: isoDate(daysFromNow(18)), service_due: isoDate(daysFromNow(40)), tax_due_date: isoDate(daysFromNow(12)),
      },
      {
        registration: "LD68 KMV", make: "Ford", model: "Fiesta", year: 2018,
        mot_expiry: isoDate(daysFromNow(210)), service_due: isoDate(daysFromNow(150)), tax_due_date: isoDate(daysFromNow(180)),
      },
    ];
    for (const v of vehicles) {
      const existing = await db.from("vehicles").select("id").eq("customer_id", customerId).eq("registration", v.registration).maybeSingle();
      if (existing.data) {
        vehicleIds.push(existing.data.id as string);
        continue;
      }
      const row = must(
        await db.from("vehicles").insert({ organization_id: orgId, location_id: locId, customer_id: customerId, ...v }).select("id").single(),
      );
      vehicleIds.push(row.id as string);
    }
  });

  // Held comms on the PRELIVE second branch (#586), so the Go-live section of
  // the manual shows a populated "what will send" list rather than an empty
  // state. On a real branch these are written by the cron runs.
  await step("held comms on the prelive branch", async () => {
    const eastside = await db.from("locations").select("id").eq("slug", `${DEMO_TENANT_SLUG}-eastside`).maybeSingle();
    if (!eastside.data || vehicleIds.length === 0 || !customerId) return;
    const nowIso = new Date().toISOString();
    const rows = [
      { kind: "mot_reminder", ref: vehicleIds[0], summary: "AB19 CDE — MOT due in 18 days (Charlie Customer)" },
      { kind: "service_reminder", ref: vehicleIds[0], summary: "AB19 CDE — service due in 40 days (Charlie Customer)" },
      { kind: "tax_reminder", ref: vehicleIds[0], summary: "AB19 CDE — road tax due in 12 days (Charlie Customer)" },
      { kind: "mot_reminder", ref: vehicleIds[1] ?? vehicleIds[0], summary: "LD68 KMV — MOT due in 210 days (Charlie Customer)" },
    ].filter((r, i, all) => all.findIndex((x) => x.kind === r.kind && x.ref === r.ref) === i);
    must(
      await db
        .from("held_comms")
        .upsert(
          rows.map((r) => ({
            location_id: eastside.data!.id,
            kind: r.kind,
            customer_id: customerId,
            ref_table: "vehicles",
            ref_id: r.ref,
            summary: r.summary,
            would_have_sent_at: nowIso,
            last_seen_at: nowIso,
          })),
          { onConflict: "location_id,kind,ref_id" },
        )
        .select("id"),
    );
  });

  const motId = serviceIds["MOT Test"];
  const fullServiceId = serviceIds["Full Service"];
  const v0 = vehicleIds[0] ?? null;

  // Bookings: one upcoming, one completed.
  await step("bookings (upcoming + completed)", async () => {
    const rows = [
      { scheduled_at: atHour(3, 10), type: "mot", status: "scheduled", service_id: motId, notes: "Annual MOT" },
      { scheduled_at: atHour(-10, 9), type: "service", status: "complete", service_id: fullServiceId, notes: "Full service" },
    ];
    for (const r of rows) {
      const existing = await db.from("bookings").select("id").eq("customer_id", customerId).eq("scheduled_at", r.scheduled_at).maybeSingle();
      if (existing.data) continue;
      must(
        await db
          .from("bookings")
          .insert({ location_id: locId, customer_id: customerId, vehicle_id: v0, duration_minutes: 60, ...r })
          .select("id"),
      );
    }
  });

  // A completed job with line items (feeds Jobs board, history and invoices).
  let jobId: string | null = null;
  await step("completed job + items", async () => {
    const existing = await db.from("jobs").select("id").eq("customer_id", customerId).eq("description", "Full service & brake check").maybeSingle();
    if (existing.data) {
      jobId = existing.data.id as string;
      return;
    }
    // INV-DEMO-001 below links this job, so its app status is "invoiced"
    // (the board's third column). "completed" is not a job status the app
    // ever writes — completeJob() sets "complete".
    const job = must(
      await db
        .from("jobs")
        .insert({ location_id: locId, customer_id: customerId, vehicle_id: v0, description: "Full service & brake check", status: "invoiced", completed_at: daysFromNow(-6).toISOString() })
        .select("id")
        .single(),
    );
    jobId = job.id as string;
    must(
      await db
        .from("job_items")
        .insert([
          { job_id: jobId, description: "Full Service", type: "labour", quantity: 1, unit_price: 189, service_id: fullServiceId },
          { job_id: jobId, description: "Oil filter", type: "part", quantity: 1, unit_price: 12.5 },
          { job_id: jobId, description: "Brake pads (front)", type: "part", quantity: 1, unit_price: 48 },
        ])
        .select("id"),
    );
  });

  // A finished-but-unbilled job — exercises the jobs board's "Done ·
  // unbilled" column (aging escalation + one-click INVOICE →).
  await step("unbilled completed job + items", async () => {
    const existing = await db.from("jobs").select("id").eq("customer_id", customerId).eq("description", "Clutch replacement").maybeSingle();
    if (existing.data) return;
    const job = must(
      await db
        .from("jobs")
        .insert({ location_id: locId, customer_id: customerId, vehicle_id: v0, description: "Clutch replacement", status: "complete", completed_at: daysFromNow(-9).toISOString() })
        .select("id")
        .single(),
    );
    must(
      await db
        .from("job_items")
        .insert([
          { job_id: job.id as string, description: "Clutch kit", type: "part", quantity: 1, unit_price: 320 },
          { job_id: job.id as string, description: "Labour", type: "labour", quantity: 1, unit_price: 190 },
        ])
        .select("id"),
    );
  });

  // Invoices: one sent (links the job so line items render), one paid.
  await step("invoices (sent + paid)", async () => {
    const invoices = [
      { invoice_number: "INV-DEMO-001", subtotal: 249.5, vat_rate: 20, vat_amount: 49.9, total: 299.4, status: "sent", job_id: jobId },
      { invoice_number: "INV-DEMO-002", subtotal: 54.85, vat_rate: 20, vat_amount: 10.97, total: 65.82, status: "paid", job_id: null, paid_at: daysFromNow(-1).toISOString() },
    ];
    for (const inv of invoices) {
      const existing = await db.from("invoices").select("id").eq("location_id", locId).eq("invoice_number", inv.invoice_number).maybeSingle();
      if (existing.data) continue;
      must(
        await db
          .from("invoices")
          .insert({
            location_id: locId,
            customer_id: customerId,
            issued_at: isoDate(daysFromNow(-8)),
            due_at: isoDate(daysFromNow(22)),
            ...inv,
          })
          .select("id"),
      );
    }
  });

  // Other customers with work booked for today, so the dashboard, the calendar
  // and the jobs board look like a working day in the manual.
  await step("a day's work for other customers", async () => {
    const bays = must(await db.from("bays").select("id, name").eq("location_id", locId));
    const bayId = (name: string) => bays.find((b) => b.name === name)?.id ?? null;
    const people = [
      {
        full_name: "Priya Shah", email: "priya.shah@example.com", phone: "+447700900201",
        car: { registration: "WP20 HNZ", make: "Nissan", model: "Qashqai", year: 2020, mot_expiry: isoDate(daysFromNow(95)), service_due: isoDate(daysFromNow(0)) },
        booking: { scheduled_at: atHour(0, 9), type: "service", status: "in_progress", service_id: fullServiceId, bay_id: bayId("Bay 1"), duration_minutes: 120, notes: "Full service. Check the squeak from the front brakes." },
        job: "Annual service, front brake squeak",
      },
      {
        full_name: "Tom Becker", email: "tom.becker@example.com", phone: "+447700900202",
        car: { registration: "KR17 VBD", make: "BMW", model: "320d", year: 2017, mot_expiry: isoDate(daysFromNow(6)), service_due: isoDate(daysFromNow(120)) },
        booking: { scheduled_at: atHour(0, 11, 30), type: "mot", status: "scheduled", service_id: motId, bay_id: bayId("MOT Bay"), duration_minutes: 60, notes: null },
        job: null,
      },
      {
        full_name: "Megan Lloyd", email: "megan.lloyd@example.com", phone: "+447700900203",
        car: { registration: "CV66 LTO", make: "Vauxhall", model: "Corsa", year: 2016, mot_expiry: isoDate(daysFromNow(180)), service_due: isoDate(daysFromNow(200)) },
        booking: { scheduled_at: atHour(0, 14), type: "repair", status: "scheduled", service_id: serviceIds["Diagnostics"], bay_id: bayId("Bay 2"), duration_minutes: 60, notes: "Engine warning light is on." },
        job: null,
      },
    ];
    for (const { car, booking, job, ...person } of people) {
      const existing = await db.from("customers").select("id").eq("organization_id", orgId).eq("email", person.email).maybeSingle();
      if (existing.data) continue;
      const customer = must(
        await db.from("customers").insert({ organization_id: orgId, preferred_location_id: locId, ...person }).select("id").single(),
      );
      const vehicle = must(
        await db.from("vehicles").insert({ organization_id: orgId, location_id: locId, customer_id: customer.id, ...car }).select("id").single(),
      );
      const owner = { location_id: locId, customer_id: customer.id, vehicle_id: vehicle.id };
      const booked = must(await db.from("bookings").insert({ ...owner, ...booking }).select("id").single());
      if (!job) continue;
      const started = must(
        await db.from("jobs").insert({ ...owner, booking_id: booked.id, description: job, status: "open", assigned_to: mechanicId }).select("id").single(),
      );
      must(
        await db
          .from("job_items")
          .insert([
            { job_id: started.id, description: "Full Service", type: "labour", quantity: 1, unit_price: 189, service_id: fullServiceId },
            { job_id: started.id, description: "Oil filter", type: "part", quantity: 1, unit_price: 12.5 },
          ])
          .select("id"),
      );
    }
  });

  // Earlier months, so the Revenue chart has bars.
  await step("paid invoices from earlier months", async () => {
    const priya = must(await db.from("customers").select("id").eq("organization_id", orgId).eq("email", "priya.shah@example.com").single());
    const subtotals = [535, 348, 742, 446, 645];
    for (const [i, subtotal] of subtotals.entries()) {
      const invoice_number = `INV-DEMO-10${i + 1}`;
      const existing = await db.from("invoices").select("id").eq("location_id", locId).eq("invoice_number", invoice_number).maybeSingle();
      if (existing.data) continue;
      const paid = daysFromNow(-30 * (i + 1));
      must(
        await db
          .from("invoices")
          .insert({
            location_id: locId, customer_id: priya.id, invoice_number, status: "paid",
            subtotal, vat_rate: 20, vat_amount: subtotal * 0.2, total: subtotal * 1.2,
            issued_at: isoDate(paid), due_at: isoDate(paid), paid_at: paid.toISOString(),
          })
          .select("id"),
      );
    }
  });

  // One customer spreading the cost of INV-DEMO-001 (Finance page).
  await step("finance application", async () => {
    const invoice = must(await db.from("invoices").select("id, total").eq("location_id", locId).eq("invoice_number", "INV-DEMO-001").single());
    must(
      await db
        .from("finance_applications")
        .upsert(
          {
            organization_id: orgId,
            location_id: locId,
            provider: "bumper",
            subject_type: "invoice",
            subject_id: invoice.id,
            subject_ref: "INV-DEMO-001",
            token: "demo-finance-application",
            order_reference: "INV-DEMO-001",
            amount: invoice.total,
            status: "in_progress",
          },
          { onConflict: "token" },
        )
        .select("id"),
    );
  });

  // Service plan + active subscription + a consumed allowance row (so the plans
  // pages + coverage badges have something to show).
  await step("service plan + active subscription", async () => {
    let planId: string;
    const existingPlan = await db.from("service_plans").select("id").eq("location_id", locId).eq("name", "Complete Care").maybeSingle();
    if (existingPlan.data) {
      planId = existingPlan.data.id as string;
    } else {
      const plan = must(
        await db
          .from("service_plans")
          .insert({
            location_id: locId,
            name: "Complete Care",
            description: "MOT + full service every year, plus 10% off everything else.",
            price_monthly_pence: 1999,
            price_annual_pence: 19900,
            discount_type: "percent",
            discount_value: 10,
            active: true,
            created_by: staffUserId,
          })
          .select("id")
          .single(),
      );
      planId = plan.id as string;
      if (motId) must(await db.from("service_plan_items").insert({ service_plan_id: planId, service_id: motId, quantity_per_period: 1 }).select("service_plan_id"));
      if (fullServiceId) must(await db.from("service_plan_items").insert({ service_plan_id: planId, service_id: fullServiceId, quantity_per_period: 1 }).select("service_plan_id"));
    }

    const periodEnd = daysFromNow(25).toISOString();
    const existingSub = await db.from("plan_subscriptions").select("id").eq("customer_id", customerId).eq("service_plan_id", planId).maybeSingle();
    let subId: string;
    if (existingSub.data) {
      subId = existingSub.data.id as string;
    } else {
      const sub = must(
        await db
          .from("plan_subscriptions")
          .insert({
            organization_id: orgId,
            location_id: locId,
            service_plan_id: planId,
            customer_id: customerId,
            stripe_subscription_id: `sub_demo_${DEMO_TENANT_SLUG}`,
            interval: "month",
            status: "active",
            current_period_end: periodEnd,
            cancel_at_period_end: false,
            paid_in_pence: 12000,
            benefits_start_at: daysFromNow(-1).toISOString(),
          })
          .select("id")
          .single(),
      );
      subId = sub.id as string;
    }

    // One consumed MOT this period (shows "0 left" / drawn value on the plan UI).
    if (motId) {
      const existingUse = await db.from("plan_service_usage").select("id").eq("plan_subscription_id", subId).eq("service_id", motId).maybeSingle();
      if (!existingUse.data) {
        must(
          await db
            .from("plan_service_usage")
            .insert({ plan_subscription_id: subId, service_id: motId, period_end: periodEnd, covered_qty: 1, walk_in_pence: 5485, status: "consumed" })
            .select("id"),
        );
      }
    }
  });

  // ── Manual v2 additions: data for the wider staff-page coverage ────────────

  // A pending quote the customer can open/approve (customer quotes pages +
  // staff quotes register + the approve-quote video).
  await step("pending quote + items", async () => {
    const existing = await db.from("quotes").select("id").eq("organization_id", orgId).eq("title", "Front brake discs & pads").maybeSingle();
    if (existing.data) return;
    const quote = must(
      await db
        .from("quotes")
        .insert({
          quote_type: "standalone",
          organization_id: orgId,
          location_id: locId,
          created_by: staffUserId,
          customer_id: customerId,
          vehicle_id: v0,
          title: "Front brake discs & pads",
          description: "Found on inspection during the full service.",
          customer_message: "Front discs are lipped and pads are at 3mm — recommend replacing both before the next MOT.",
          subtotal: 190,
          vat_rate: 20,
          vat_amount: 38,
          total: 228,
          status: "pending",
          slug: "demo-brakes-quote",
          token_hash: "0".repeat(64), // never a real link — portal pages don't need the raw token
          link_token_encrypted: "demo", // without one the page says the quote is too old for a reminder
          sent_at: daysFromNow(-2).toISOString(),
          viewed_at: daysFromNow(-1).toISOString(),
          viewed_count: 1,
          expires_at: daysFromNow(12).toISOString(),
        })
        .select("id")
        .single(),
    );
    must(
      await db.from("quote_items").insert([
        { quote_id: quote.id, description: "Front brake discs (pair)", type: "part", quantity: 1, unit_price: 98, sort_order: 0 },
        { quote_id: quote.id, description: "Front brake pads", type: "part", quantity: 1, unit_price: 44, sort_order: 1 },
        { quote_id: quote.id, description: "Fitting", type: "labour", quantity: 1, unit_price: 48, sort_order: 2 },
      ]).select("id"),
    );
  });

  // Suppliers + a purchase order (Suppliers + Purchase orders pages).
  let supplierId: string | null = null;
  await step("suppliers", async () => {
    const suppliers = [
      { name: "MotorParts Direct", contact_email: "orders@motorparts.example", contact_phone: "0161 000 0001", notes: "Next-day on brake components." },
      { name: "TyreHub Wholesale", contact_email: "sales@tyrehub.example", contact_phone: "0161 000 0002", notes: null },
    ];
    for (const s of suppliers) {
      const existing = await db.from("suppliers").select("id").eq("location_id", locId).eq("name", s.name).maybeSingle();
      if (existing.data) {
        supplierId ??= existing.data.id as string;
        continue;
      }
      const row = must(await db.from("suppliers").insert({ location_id: locId, ...s }).select("id").single());
      supplierId ??= row.id as string;
    }
  });

  // Ordering config per supplier (#568) — one on the full manual route (order
  // email + catalogue link), one punch-out only, so the Suppliers page shows
  // both Ordering states.
  await step("supplier ordering setup", async () => {
    const ordering = [
      {
        name: "MotorParts Direct",
        punchout_url_template: "https://catalogue.motorparts.example/search?vrm={reg}&q={query}",
        order_email: "parts@motorparts.example",
        account_number: "SM-4471",
      },
      {
        name: "TyreHub Wholesale",
        punchout_url_template: "https://trade.tyrehub.example/basket?add={query}",
        order_email: null,
        account_number: "TH-9902",
      },
    ];
    for (const o of ordering) {
      const supplier = await db.from("suppliers").select("id").eq("location_id", locId).eq("name", o.name).maybeSingle();
      if (!supplier.data) continue;
      const existing = await db
        .from("supplier_integrations")
        .select("supplier_id")
        .eq("supplier_id", supplier.data.id)
        .maybeSingle();
      if (existing.data) continue;
      must(
        await db
          .from("supplier_integrations")
          .insert({
            supplier_id: supplier.data.id,
            location_id: locId,
            kind: "manual",
            enabled: true,
            punchout_url_template: o.punchout_url_template,
            order_email: o.order_email,
            account_number: o.account_number,
          })
          .select("supplier_id")
          .single(),
      );
    }
  });

  await step("purchase order + items", async () => {
    if (!supplierId) throw new Error("no supplier");
    const existing = await db.from("purchase_orders").select("id").eq("location_id", locId).eq("reference", "PO-DEMO-001").maybeSingle();
    if (existing.data) return;
    const pads = await db.from("products").select("id").eq("location_id", locId).eq("name", "Brake pads (front)").maybeSingle();
    const po = must(
      await db
        .from("purchase_orders")
        .insert({
          location_id: locId,
          supplier_id: supplierId,
          reference: "PO-DEMO-001",
          status: "ordered",
          notes: "Restock before the weekend rush.",
          created_by: staffUserId,
          ordered_at: daysFromNow(-1).toISOString(),
        })
        .select("id")
        .single(),
    );
    must(
      await db.from("purchase_order_items").insert([
        { purchase_order_id: po.id, product_id: pads.data?.id ?? null, description: "Brake pads (front)", quantity: 10, unit_cost: 22, sort_order: 0 },
        { purchase_order_id: po.id, product_id: null, description: "Brake discs (pair)", quantity: 4, unit_cost: 55, sort_order: 1 },
      ]).select("id"),
    );
  });

  // A second PO left as a draft, so the Purchase orders page shows the
  // supplier-ordering actions (Send to supplier / Import confirmation) that
  // only a draft against an ordering-enabled supplier gets (#568).
  await step("draft purchase order", async () => {
    const existing = await db.from("purchase_orders").select("id").eq("location_id", locId).eq("reference", "PO-DEMO-002").maybeSingle();
    if (existing.data) return;
    const motorparts = await db.from("suppliers").select("id").eq("location_id", locId).eq("name", "MotorParts Direct").maybeSingle();
    const filter = await db.from("products").select("id").eq("location_id", locId).eq("name", "Oil filter").maybeSingle();
    const po = must(
      await db
        .from("purchase_orders")
        .insert({
          location_id: locId,
          supplier_id: motorparts.data?.id ?? supplierId,
          reference: "PO-DEMO-002",
          status: "draft",
          notes: "Collection before 4pm please.",
          created_by: staffUserId,
        })
        .select("id")
        .single(),
    );
    must(
      await db.from("purchase_order_items").insert([
        { purchase_order_id: po.id, product_id: filter.data?.id ?? null, description: "Oil filter", quantity: 6, unit_cost: 5.2, sort_order: 0 },
        { purchase_order_id: po.id, product_id: null, description: "Screenwash 5L", quantity: 4, unit_cost: 3.4, sort_order: 1 },
      ]).select("id"),
    );
  });

  // Courtesy cars: one available, one out on loan (Courtesy cars page + tile).
  await step("courtesy cars + live loan", async () => {
    const cars = [
      { registration: "CC70 AAA", make: "Toyota", model: "Aygo", notes: "Small + economical." },
      { registration: "CC71 BBB", make: "Kia", model: "Picanto", notes: null },
    ];
    const carIds: string[] = [];
    for (const c of cars) {
      const existing = await db.from("courtesy_cars").select("id").eq("location_id", locId).eq("registration", c.registration).maybeSingle();
      if (existing.data) {
        carIds.push(existing.data.id as string);
        continue;
      }
      const row = must(await db.from("courtesy_cars").insert({ location_id: locId, active: true, ...c }).select("id").single());
      carIds.push(row.id as string);
    }
    const existingLoan = await db.from("courtesy_car_loans").select("id").eq("car_id", carIds[0]).is("returned_at", null).maybeSingle();
    if (!existingLoan.data && carIds[0]) {
      must(
        await db
          .from("courtesy_car_loans")
          .insert({
            location_id: locId,
            car_id: carIds[0],
            customer_id: customerId,
            job_id: jobId,
            loaned_at: daysFromNow(-1).toISOString(),
            due_back_at: daysFromNow(1).toISOString(),
            fuel_out: 6, // eighths of a tank — 6/8 = ¾

            odometer_out: 24310,
            condition_out: "Clean, small scuff rear bumper.",
            created_by: staffUserId,
          })
          .select("id"),
      );
    }
  });

  // A fleet company (Fleet page).
  await step("fleet company", async () => {
    const existing = await db.from("fleet_companies").select("id").eq("location_id", locId).eq("name", "Speedy Couriers Ltd").maybeSingle();
    if (existing.data) return;
    must(
      await db
        .from("fleet_companies")
        .insert({
          location_id: locId,
          name: "Speedy Couriers Ltd",
          contact_name: "Dana Fleet",
          contact_email: "fleet@speedy.example",
          contact_phone: "0161 000 0003",
          notes: "12 vans; MOTs staggered quarterly.",
        })
        .select("id"),
    );
  });

  // A tyre check on the completed job's vehicle (job detail + customer history).
  await step("tyre check", async () => {
    if (!v0) throw new Error("no vehicle");
    const existing = await db.from("tyre_checks").select("id").eq("vehicle_id", v0).maybeSingle();
    if (existing.data) return;
    must(
      await db
        .from("tyre_checks")
        .insert({
          vehicle_id: v0,
          location_id: locId,
          checked_at: daysFromNow(-10).toISOString(),
          nsf_depth: 4.5, osf_depth: 4.2, nsr_depth: 6.1, osr_depth: 6.0,
          notes: "Fronts approaching 3mm — advise replacement within 6 months.",
        })
        .select("id"),
    );
  });

  // Staff notifications for the owner (bell + Notifications page).
  await step("staff notifications", async () => {
    if (!staffUserId) throw new Error("no staff user");
    const rows = [
      { kind: "booking.created", title: "New booking", body: "Charlie Customer booked an MOT for AB19 CDE." },
      { kind: "invoice.paid", title: "Invoice paid", body: "INV-DEMO-002 (£65.82) was paid by card." },
      { kind: "quote.approved", title: "Quote viewed", body: "Charlie Customer viewed 'Front brake discs & pads'." },
    ];
    for (const n of rows) {
      const existing = await db.from("staff_notifications").select("id").eq("user_id", staffUserId).eq("title", n.title).maybeSingle();
      if (existing.data) continue;
      must(
        await db
          .from("staff_notifications")
          .insert({ user_id: staffUserId, location_id: locId, organization_id: orgId, href: "/staff", ...n })
          .select("id"),
      );
    }
  });

  // ── 2026.07.3 wave (#497–#508): rows the new manual sections shoot ─────────

  await step("trade account on Charlie + statement history", async () => {
    if (!customerId) throw new Error("no customer");
    must(
      await db
        .from("customers")
        .update({ account_customer: true, payment_terms_days: 30, credit_limit: 2000, consolidated_billing: true })
        .eq("id", customerId)
        .select("id"),
    );
    // One open account invoice + a part-payment so the panel/statement shots
    // show a real balance (idempotent by invoice number).
    const existing = await db.from("invoices").select("id").eq("invoice_number", "SMI-ACC-0001").maybeSingle();
    if (!existing.data) {
      const inv = must(
        await db
          .from("invoices")
          .insert({
            location_id: locId,
            organization_id: orgId,
            customer_id: customerId,
            invoice_number: "SMI-ACC-0001",
            status: "sent",
            subtotal: 400,
            vat_rate: 20,
            vat_amount: 80,
            total: 480,
            amount_paid: 200,
            issued_at: isoDate(daysFromNow(-20)),
            due_at: isoDate(daysFromNow(10)),
          })
          .select("id")
          .single(),
      );
      const pay = must(
        await db
          .from("payments")
          .insert({
            location_id: locId,
            organization_id: orgId,
            customer_id: customerId,
            amount: 200,
            method: "bank_transfer",
            reference: "BACS 2201",
            received_at: isoDate(daysFromNow(-6)),
          })
          .select("id")
          .single(),
      );
      must(await db.from("payment_allocations").insert({ payment_id: pay.id, invoice_id: inv.id, amount: 200 }).select("id"));
    }
  });

  await step("deferred-work bank rows", async () => {
    if (!customerId) throw new Error("no customer");
    const { data: veh } = await db.from("vehicles").select("id").eq("customer_id", customerId).limit(1).maybeSingle();
    const rows = [
      { description: "Rear brake pads at 3mm — replace soon", price: 138, rag: "amber" as const },
      { description: "Front tyres on the legal limit", price: 210, rag: "red" as const },
    ];
    for (const r of rows) {
      const existing = await db.from("deferred_work").select("id").eq("description", r.description).maybeSingle();
      if (existing.data) continue;
      must(
        await db
          .from("deferred_work")
          .insert({
            location_id: locId,
            organization_id: orgId,
            customer_id: customerId,
            vehicle_id: veh?.id ?? null,
            source: "quote_item",
            status: "open",
            followup_count: 1,
            last_followup_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
            ...r,
          })
          .select("id"),
      );
    }
  });

  await step("signed work authorisation", async () => {
    if (!customerId) throw new Error("no customer");
    const existing = await db.from("work_authorisations").select("id").eq("signed_name", "Charlie Customer").maybeSingle();
    if (existing.data) return;
    must(
      await db
        .from("work_authorisations")
        .insert({
          location_id: locId,
          organization_id: orgId,
          job_id: jobId,
          customer_id: customerId,
          kind: "initial",
          method: "quote_approval",
          status: "authorised",
          authorised_total: 228,
          items_snapshot: [
            { description: "Front brake discs (pair)", type: "part", quantity: 1, unit_price: 98, vat_rate: 20 },
            { description: "Front brake pads", type: "part", quantity: 1, unit_price: 44, vat_rate: 20 },
            { description: "Fitting", type: "labour", quantity: 1, unit_price: 48, vat_rate: 20 },
          ],
          signed_name: "Charlie Customer",
          authorised_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
        })
        .select("id"),
    );
  });

  await step("imported service history + past invoice", async () => {
    if (!customerId) throw new Error("no customer");
    const { data: veh } = await db.from("vehicles").select("id").eq("customer_id", customerId).limit(1).maybeSingle();
    if (!veh) throw new Error("no vehicle");
    const entries = [
      { happened_on: "2024-03-05", mileage: 41200, description: "Full service, oil & filters (previous system)", total: 189.5 },
      { happened_on: "2024-11-12", mileage: 47810, description: "Cambelt & water pump replaced (previous system)", total: 486 },
    ];
    for (const e of entries) {
      const existing = await db.from("vehicle_history_entries").select("id").eq("description", e.description).maybeSingle();
      if (existing.data) continue;
      must(
        await db
          .from("vehicle_history_entries")
          .insert({ organization_id: orgId, vehicle_id: veh.id, source: "import", ...e })
          .select("id"),
      );
    }
    const inv = await db.from("imported_invoices").select("id").eq("invoice_number", "TM-4471").maybeSingle();
    if (!inv.data) {
      must(
        await db
          .from("imported_invoices")
          .insert({
            organization_id: orgId,
            customer_id: customerId,
            vehicle_id: veh.id,
            invoice_number: "TM-4471",
            issued_on: "2023-05-14",
            total: 312.4,
            status: "Paid",
            description: "Clutch replacement (previous system)",
          })
          .select("id"),
      );
    }
  });

  await step("mini-site settings row (unpublished — root stays the splash)", async () => {
    must(
      await db
        .from("org_sites")
        .upsert({
          organization_id: orgId,
          published: false,
          strapline: "Colindale's honest garage — MOTs while you wait.",
          about: "Family-run since 1998. DVSA-approved MOT centre with four bays.",
        })
        .select("organization_id"),
    );
  });

  // ── Customers and marketing pages: enough people for the lists to look real ──

  const people: Record<string, string> = {};
  await step("more customers + cars", async () => {
    const rows = [
      { name: "Hannah Reid", phone: "+447700900201", email: true, sms: true, last: 40, car: ["KP17 HRD", "Nissan", "Qashqai", 2017, -9, 60, null] },
      { name: "Raj Patel", phone: "+447700900202", email: true, sms: false, last: 200, car: ["YE20 RPT", "Toyota", "Yaris", 2020, 6, 25, null] },
      { name: "Grace Lin", phone: "+447700900203", email: true, sms: true, last: 410, car: ["MA18 GLN", "Honda", "Jazz", 2018, 358, 120, -7] },
      { name: "Owen Hughes", phone: "+447700900204", email: true, sms: true, last: 430, car: ["CN66 OWH", "Vauxhall", "Astra", 2016, 351, 45, -14] },
      { name: "Sofia Rossi", phone: "+447700900205", email: false, sms: false, last: 520, car: ["BX19 SRS", "Fiat", "500", 2019, 340, 200, -25] },
      { name: "Luke Marsh", phone: "+447700900206", email: true, sms: false, last: 90, fleet: true, car: ["FL21 VAN", "Ford", "Transit", 2021, 33, 14, null] },
      { name: "Nina Cole", phone: "+447700900207", email: true, sms: false, last: 60, fleet: true, car: ["FL22 VAN", "Ford", "Transit", 2022, 122, 80, null] },
    ] as const;
    const fleet = await db.from("fleet_companies").select("id").eq("location_id", locId).eq("name", "Speedy Couriers Ltd").maybeSingle();
    for (const r of rows) {
      const email = `${r.name.toLowerCase().replace(" ", ".")}@example.com`;
      const existing = await db.from("customers").select("id").eq("organization_id", orgId).eq("email", email).maybeSingle();
      if (existing.data) {
        people[r.name] = existing.data.id as string;
        continue;
      }
      const customer = must(
        await db
          .from("customers")
          .insert({
            organization_id: orgId,
            preferred_location_id: locId,
            full_name: r.name,
            email,
            phone: r.phone,
            marketing_email_consent: r.email,
            marketing_sms_consent: r.sms,
            fleet_company_id: "fleet" in r ? (fleet.data?.id ?? null) : null,
          })
          .select("id")
          .single(),
      );
      people[r.name] = customer.id as string;
      const [registration, make, model, year, mot, service, testedElsewhere] = r.car;
      const vehicle = must(
        await db
          .from("vehicles")
          .insert({
            organization_id: orgId,
            location_id: locId,
            customer_id: customer.id,
            registration,
            make,
            model,
            year,
            mot_expiry: isoDate(daysFromNow(mot)),
            service_due: isoDate(daysFromNow(service)),
            ...(testedElsewhere != null && {
              last_mot_test_date: isoDate(daysFromNow(testedElsewhere)),
              moted_elsewhere_at: daysFromNow(testedElsewhere + 1).toISOString(),
            }),
          })
          .select("id")
          .single(),
      );
      const job = must(
        await db
          .from("jobs")
          .insert({ location_id: locId, customer_id: customer.id, vehicle_id: vehicle.id, description: "Interim service", status: "invoiced", completed_at: daysFromNow(-r.last).toISOString() })
          .select("id")
          .single(),
      );
      // Paid, because "Last in" counts paid invoices.
      must(
        await db
          .from("invoices")
          .insert({
            location_id: locId,
            organization_id: orgId,
            customer_id: customer.id,
            job_id: job.id,
            invoice_number: `INV-DEMO-${registration.replace(" ", "")}`,
            status: "paid",
            subtotal: 119,
            vat_rate: 20,
            vat_amount: 23.8,
            total: 142.8,
            amount_paid: 142.8,
            issued_at: isoDate(daysFromNow(-r.last)),
            due_at: isoDate(daysFromNow(30 - r.last)),
            paid_at: daysFromNow(-r.last).toISOString(),
          })
          .select("id"),
      );
    }
  });

  await step("sent reminders + campaigns", async () => {
    const existing = await db.from("reminders").select("id").eq("organization_id", orgId).eq("type", "campaign").limit(1);
    if (existing.data?.length) return;
    const { data: list } = await db.from("customers").select("id, full_name, email").in("id", Object.values(people));
    const { data: cars } = await db.from("vehicles").select("id, customer_id, registration").in("customer_id", Object.values(people));
    const consented = (list ?? []).filter((c) => c.full_name !== "Sofia Rossi");
    const campaign = (subject: string, body: string, days: number, opened: number, clicked: number) =>
      consented.map((c, i) => ({
        type: "campaign",
        subject,
        message_text: body,
        customer_id: c.id,
        recipient_email: c.email,
        sent_at: daysFromNow(-days).toISOString(),
        delivered_at: daysFromNow(-days).toISOString(),
        opened_at: i < opened ? daysFromNow(-days + 1).toISOString() : null,
        clicked_at: i < clicked ? daysFromNow(-days + 1).toISOString() : null,
      }));
    const nudge = (name: string, days: number, type: "mot" | "service") => {
      const car = cars?.find((v) => v.customer_id === people[name]);
      return {
        type,
        subject: `${car?.registration}: ${type === "mot" ? "MOT" : "service"} due soon`,
        message_text: `Hi ${name.split(" ")[0]}, your ${type === "mot" ? "MOT" : "service"} is due soon. Book online at a time that suits you.`,
        customer_id: people[name],
        vehicle_id: car?.id ?? null,
        recipient_email: list?.find((c) => c.id === people[name])?.email,
        sent_at: daysFromNow(-days).toISOString(),
      };
    };
    for (const batch of [
      campaign("Winter check for £25", "Get your battery, tyres, lights and wipers checked before the cold sets in. £25 this month.", 35, 4, 2),
      campaign("15% off servicing in September", "Book a full service this month and save 15%.", 75, 3, 1),
      [nudge("Hannah Reid", 12, "mot"), nudge("Raj Patel", 3, "mot"), nudge("Luke Marsh", 5, "service")],
    ]) {
      must(await db.from("reminders").insert(batch.map((r) => ({ ...r, organization_id: orgId, location_id: locId, channel: "email", status: "sent" }))).select("id"));
    }
  });

  await step("AI receptionist + conversations", async () => {
    must(
      await db
        .from("receptionist_configs")
        .upsert({ location_id: locId, enabled: true, twilio_number: "+441614960100", forward_to_phone: "+441614960000" }, { onConflict: "location_id" })
        .select("id"),
    );
    const existing = await db.from("receptionist_conversations").select("id").eq("location_id", locId).limit(1);
    if (existing.data?.length) return;
    const booking = await db.from("bookings").select("id").eq("customer_id", customerId).eq("status", "scheduled").limit(1).maybeSingle();
    const day = daysFromNow(3).toLocaleDateString("en-GB", { weekday: "long" });
    const at = (hoursAgo: number, minute: number) => new Date(Date.now() - hoursAgo * 3_600_000 + minute * 60_000).toISOString();
    const chat = (hoursAgo: number, lines: string[]) => ({
      messages: lines.map((content, i) => ({ role: i % 2 ? "user" : "assistant", content, at: at(hoursAgo, i) })),
      started_at: at(hoursAgo, 0),
      last_message_at: at(hoursAgo, lines.length - 1),
      source: "missed_call",
      location_id: locId,
    });
    must(
      await db
        .from("receptionist_conversations")
        .insert([
          {
            ...chat(2, [
              "Hi, sorry we missed your call. This is Smith Motors. How can we help?",
              "Hi, I need an MOT for my Golf please",
              `An MOT is £54.85 and takes about an hour. We have a space on ${day} at 09:00 or 11:00. Which suits you?`,
              "11 please",
              `You're booked in for an MOT on ${day} at 11:00. See you then.`,
            ]),
            customer_phone: DEMO_CUSTOMER.phone,
            customer_id: customerId,
            status: "completed",
            booking_id: booking.data?.id ?? null,
          },
          {
            ...chat(5, [
              "Hi, sorry we missed your call. This is Smith Motors. How can we help?",
              "There's a grinding noise when I brake. What is it?",
              "I'd like one of the team to talk to you about that. They'll be in touch as soon as they can.",
            ]),
            customer_phone: "+447700900201",
            customer_id: people["Hannah Reid"] ?? null,
            status: "handed_off",
          },
        ])
        .select("id"),
    );
  });

  await step("recovered deferred work", async () => {
    const existing = await db.from("deferred_work").select("id").eq("status", "recovered").limit(1);
    if (existing.data?.length) return;
    must(
      await db
        .from("deferred_work")
        .insert({
          location_id: locId,
          organization_id: orgId,
          customer_id: people["Nina Cole"],
          source: "quote_item",
          status: "recovered",
          recovered_at: new Date().toISOString(),
          description: "Replace both front wishbones",
          price: 265,
          rag: "amber",
        })
        .select("id"),
    );
  });

  // Tyre care is off by default; without this its page is only a notice.
  await step("tyre care switched on + suggestions", async () => {
    must(await db.from("feature_flags").upsert({ key: "tyre_care", enabled: true }).select("key"));
    const existing = await db.from("tyre_recommendations").select("id").eq("location_id", locId).limit(1);
    if (existing.data?.length) return;
    const car = async (name: string) =>
      must(await db.from("vehicles").select("id, customer_id").eq("customer_id", people[name]).limit(1).single());
    const [first, second] = [await car("Grace Lin"), await car("Owen Hughes")];
    must(
      await db
        .from("tyre_recommendations")
        .insert([
          {
            location_id: locId, customer_id: first.customer_id, vehicle_id: first.id, service_type: "rotation", confidence: "high",
            evidence: { rule_key: "rotation.tread_differential", rule_version: 1, inputs: {}, reason: "At your last check the front tyres were 1.6 mm more worn than the rears — rotating them evens out the wear and gets more life from the set." },
          },
          {
            location_id: locId, customer_id: second.customer_id, vehicle_id: second.id, service_type: "alignment", confidence: "high",
            evidence: { rule_key: "alignment.axle_split", rule_version: 1, inputs: {}, reason: "At your last check the front left tyre was 1.8 mm more worn than the front right, which usually means the wheels need aligning." },
          },
        ])
        .select("id"),
    );
  });

  summary();
}

function summary() {
  console.log(`\nDone — ${okCount} steps ok, ${failCount} skipped.`);
  console.log(`Staff login:    ${DEMO_STAFF.email} / ${DEMO_PASSWORD}`);
  console.log(`Customer login: ${DEMO_CUSTOMER.email} / ${DEMO_PASSWORD}\n`);
}

main().catch((err) => {
  console.error("\nSeed failed:", err);
  process.exit(1);
});
