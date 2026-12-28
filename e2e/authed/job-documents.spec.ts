import http from "node:http";
import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { DEMO_TENANT_SLUG } from "../../scripts/demo-constants";
import { claimSummary, removeJobDocuments } from "../../src/lib/job-documents";
import { latestRelease } from "../../src/lib/release-notes";
import { FAKE_ANTHROPIC_PORT, STAFF_STATE, TENANT_ORIGIN, localEnv } from "./helpers";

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

// Stands in for the Anthropic API: the first summary fails, later ones succeed.
const SUMMARY = {
  documentType: "Inspection report",
  registration: "ZZ99 ZZZ",
  summary: "The front brake pads are close to the limit.",
  keyPoints: [{ text: "Front pads measured at 2 mm", page: 2 }],
  recommendedWork: [{ text: "Replace the front pads", page: 2 }],
  amounts: [{ label: "Quoted", amount: "£180.00", page: 3 }],
  dates: [],
};
let summaryRequests = 0;
const fakeAnthropic = http.createServer((req, res) => {
  req.resume().on("end", () => {
    const send = (status: number, body: object) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.url?.includes("count_tokens")) return send(200, { input_tokens: 5000 });
    summaryRequests += 1;
    if (summaryRequests === 1) return send(400, { type: "error", error: { type: "invalid_request_error", message: "no credit" } });
    setTimeout(
      () =>
        send(200, {
          id: "msg_e2e",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-6",
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 5000, output_tokens: 300 },
          content: [{ type: "text", text: JSON.stringify(SUMMARY) }],
        }),
      1500,
    );
  });
});

const setSummaries = async (enabled: boolean) => {
  const { error } = await admin.from("feature_flags").upsert({ key: "job_document_summaries", enabled });
  if (error) throw error;
};

test.beforeAll(async () => {
  await setSummaries(false);
  await new Promise<void>((resolve, reject) =>
    fakeAnthropic.once("error", reject).listen(FAKE_ANTHROPIC_PORT, "127.0.0.1", resolve),
  );
  const { error: flagError } = await admin.from("feature_flags").upsert({ key: "job_documents", enabled: true });
  if (flagError) throw flagError;
  const org = await admin.from("organizations").select("id").eq("slug", DEMO_TENANT_SLUG).single();
  if (org.error) throw org.error;
  // The seeded garage's main branch shares its slug; its second branch doesn't.
  const branch = await admin.from("locations").select("id").eq("slug", DEMO_TENANT_SLUG).single();
  if (branch.error) throw branch.error;
  locationId = branch.data.id;
  // Repeated local runs would otherwise use up the demo garage's monthly AI.
  await admin.from("ai_usage_events").delete().eq("location_id", locationId);
  const customer = await admin
    .from("customers")
    .insert({ organization_id: org.data.id, preferred_location_id: locationId, full_name: "Doc Test", email: `docs-${Date.now()}@example.test` })
    .select("id")
    .single();
  if (customer.error) throw customer.error;
  customerId = customer.data.id;
  const vehicle = await admin
    .from("vehicles")
    .insert({ organization_id: org.data.id, location_id: locationId, customer_id: customerId, registration: "ZZ11 PDF" })
    .select("id")
    .single();
  if (vehicle.error) throw vehicle.error;
  const job = await admin
    .from("jobs")
    .insert({ location_id: locationId, customer_id: customerId, vehicle_id: vehicle.data.id, description: "Job documents test" })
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
  if (customerId) await admin.from("vehicles").delete().eq("customer_id", customerId);
  if (customerId) await admin.from("customers").delete().eq("id", customerId);
  await admin.from("feature_flags").delete().in("key", ["job_documents", "job_document_summaries"]);
  fakeAnthropic.closeAllConnections();
  fakeAnthropic.close();
});

// Work in the job's branch, whichever one the owner would land on by default.
test.beforeEach(async ({ context }) => {
  await context.addCookies([{ name: "active_location", value: locationId, url: TENANT_ORIGIN }]);
  // Otherwise the What's new popup opens over the page mid-test.
  await context.addInitScript((version) => localStorage.setItem("whats-new-seen", version), latestRelease().version);
});

// The load event can fire before React attaches to the file box, and a file
// chosen before that is ignored, so wait for React first.
async function openJob(page: Page) {
  await page.goto(`/staff/jobs/${jobId}`);
  await expect
    .poll(() => page.getByLabel("Choose a PDF").evaluate((el) => Object.keys(el).some((key) => key.startsWith("__reactProps"))))
    .toBe(true);
}

test("staff add, open and delete a PDF on a job", async ({ page }) => {
  await openJob(page);
  const input = page.getByLabel("Choose a PDF");

  await input.setInputFiles({ ...pdfFile("fake.pdf"), buffer: Buffer.from("<html>not a pdf</html>") });
  await expect(page.getByText("That file isn't a PDF.")).toBeVisible();
  expect(await storedFiles()).toBe(0);

  await input.setInputFiles(pdfFile("Warranty report.pdf"));
  const link = page.getByRole("link", { name: "Warranty report.pdf" });
  await expect(link).toBeVisible();
  expect(await storedFiles()).toBe(1);
  // Summaries have their own flag, and nothing is sent to the AI without it.
  await expect(page.getByRole("button", { name: "Summarise" })).toHaveCount(0);
  expect(summaryRequests).toBe(0);

  const opened = await page.request.get((await link.getAttribute("href"))!);
  expect(opened.headers()["content-type"]).toContain("application/pdf");
  expect((await opened.body()).equals(PDF)).toBe(true);

  await page.getByRole("button", { name: "Delete Warranty report.pdf" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(link).toHaveCount(0);
  expect(await storedFiles()).toBe(0);
});

test("staff ask for a summary, and it is kept", async ({ page }) => {
  await setSummaries(true);
  try {
    await openJob(page);
    await page.getByLabel("Choose a PDF").setInputFiles(pdfFile("Inspection.pdf"));
    // Uploading alone costs nothing.
    const summarise = page.getByRole("button", { name: "Summarise Inspection.pdf" });
    await expect(summarise).toBeVisible();
    expect(summaryRequests).toBe(0);

    await summarise.click();
    await expect(page.getByText("The summary didn't finish. The PDF itself is saved.")).toBeVisible({ timeout: 20_000 });

    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Summarising. You can leave this page.")).toBeVisible();
    // Opens by itself for the person who asked.
    const keyPoint = page.getByText(SUMMARY.keyPoints[0]!.text);
    await expect(keyPoint).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("This PDF is for ZZ99 ZZZ, but the job is for ZZ11 PDF.")).toBeVisible();

    // After that it's one line, with the warning still showing, and it can't be
    // paid for again.
    await page.reload();
    await expect(page.getByText(SUMMARY.documentType)).toBeVisible();
    await expect(keyPoint).toBeHidden();
    await expect(page.getByText("This PDF is for ZZ99 ZZZ")).toBeVisible();
    await expect(summarise).toHaveCount(0);
    const { data: docs } = await admin.from("job_documents").select("id").eq("job_id", jobId);
    expect(await claimSummary(admin, docs![0]!.id)).toBeNull();

    await page.getByText(SUMMARY.documentType).click();
    await expect(page.getByRole("link", { name: "page 3" })).toHaveAttribute("href", /\/documents\/[\w-]+#page=3$/);
  } finally {
    await removeJobDocuments(admin, { jobId });
    await setSummaries(false);
  }
});

test("erasing a customer removes the files on their jobs", async ({ page }) => {
  await openJob(page);
  await page.getByLabel("Choose a PDF").setInputFiles(pdfFile("Old invoice.pdf"));
  await expect(page.getByRole("link", { name: "Old invoice.pdf" })).toBeVisible();

  expect(await removeJobDocuments(admin, { customerId: crypto.randomUUID() })).toEqual({ removed: 0 });
  expect(await storedFiles()).toBe(1);
  expect(await removeJobDocuments(admin, { customerId })).toEqual({ removed: 1 });
  expect(await storedFiles()).toBe(0);
});
