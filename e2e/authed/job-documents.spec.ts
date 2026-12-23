import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { DEMO_TENANT_SLUG } from "../../scripts/demo-constants";
import { removeJobDocuments } from "../../src/lib/job-documents";
import { latestRelease } from "../../src/lib/release-notes";
import { STAFF_STATE, TENANT_ORIGIN, localEnv } from "./helpers";

test.use({ storageState: STAFF_STATE });

// The whole journey against real Postgres and storage: browser upload, the
// server's PDF check, opening, deleting, and removal by customer (which
// relies on the join through jobs).

const url = localEnv("NEXT_PUBLIC_SUPABASE_URL");
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
  throw new Error("job-documents.spec refuses to run against non-local Supabase.");
}
const admin = createClient(url, localEnv("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const pdfFile = (name: string) => ({ name, mimeType: "application/pdf", buffer: PDF });

let locationId = "";
let customerId = "";
let jobId = "";

const storedFiles = async () => {
  const { data, error } = await admin.storage.from("job-documents").list(`${locationId}/${jobId}`);
  if (error) throw error;
  return data.length;
};

test.beforeAll(async () => {
  const { error: flagError } = await admin.from("feature_flags").upsert({ key: "job_documents", enabled: true });
  if (flagError) throw flagError;
  const org = await admin.from("organizations").select("id").eq("slug", DEMO_TENANT_SLUG).single();
  if (org.error) throw org.error;
  // The seeded garage's main branch shares its slug; its second branch doesn't.
  const branch = await admin.from("locations").select("id").eq("slug", DEMO_TENANT_SLUG).single();
  if (branch.error) throw branch.error;
  locationId = branch.data.id;
  const customer = await admin
    .from("customers")
    .insert({ organization_id: org.data.id, preferred_location_id: locationId, full_name: "Doc Test", email: `docs-${Date.now()}@example.test` })
    .select("id")
    .single();
  if (customer.error) throw customer.error;
  customerId = customer.data.id;
  const job = await admin
    .from("jobs")
    .insert({ location_id: locationId, customer_id: customerId, description: "Job documents test" })
    .select("id")
    .single();
  if (job.error) throw job.error;
  jobId = job.data.id;
});

test.afterAll(async () => {
  if (jobId) {
    await removeJobDocuments(admin, { jobId });
    await admin.from("jobs").delete().eq("id", jobId);
  }
  if (customerId) await admin.from("customers").delete().eq("id", customerId);
  await admin.from("feature_flags").delete().eq("key", "job_documents");
});

// Work in the job's branch, whichever one the owner would land on by default.
test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: "active_location", value: locationId, url: TENANT_ORIGIN }]);
  // Otherwise the What's new popup opens over the page mid-test.
  await context.addInitScript((version) => localStorage.setItem("whats-new-seen", version), latestRelease().version);
});

test("staff add, open and delete a PDF on a job", async ({ page }) => {
  await page.goto(`/staff/jobs/${jobId}`);
  const input = page.getByLabel("Choose a PDF");

  await input.setInputFiles({ ...pdfFile("fake.pdf"), buffer: Buffer.from("<html>not a pdf</html>") });
  await expect(page.getByText("That file isn't a PDF.")).toBeVisible();
  expect(await storedFiles()).toBe(0);

  await input.setInputFiles(pdfFile("Warranty report.pdf"));
  const link = page.getByRole("link", { name: "Warranty report.pdf" });
  await expect(link).toBeVisible();
  expect(await storedFiles()).toBe(1);

  const opened = await page.request.get((await link.getAttribute("href"))!);
  expect(opened.headers()["content-type"]).toContain("application/pdf");
  expect((await opened.body()).equals(PDF)).toBe(true);

  await page.getByRole("button", { name: "Delete Warranty report.pdf" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(link).toHaveCount(0);
  expect(await storedFiles()).toBe(0);
});

test("erasing a customer removes the files on their jobs", async ({ page }) => {
  await page.goto(`/staff/jobs/${jobId}`);
  await page.getByLabel("Choose a PDF").setInputFiles(pdfFile("Old invoice.pdf"));
  await expect(page.getByRole("link", { name: "Old invoice.pdf" })).toBeVisible();

  expect(await removeJobDocuments(admin, { customerId: crypto.randomUUID() })).toEqual({ removed: 0 });
  expect(await storedFiles()).toBe(1);
  expect(await removeJobDocuments(admin, { customerId })).toEqual({ removed: 1 });
  expect(await storedFiles()).toBe(0);
});
