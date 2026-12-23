import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { DEMO_TENANT_SLUG } from "../../scripts/demo-constants";
import { latestRelease } from "../../src/lib/release-notes";
import { STAFF_STATE, localEnv } from "./helpers";

test.use({ storageState: STAFF_STATE });

const url = localEnv("NEXT_PUBLIC_SUPABASE_URL");
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
  throw new Error("ai-limit.spec refuses to run against non-local Supabase.");
}
const admin = createClient(url, localEnv("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const clear = () => admin.from("ai_usage_events").delete().eq("feature", "e2e_limit");
test.afterAll(clear);

test("at the monthly limit the owner sees it and AI tools say why they stopped", async ({ page }) => {
  await clear();
  const branch = await admin.from("locations").select("id, organization_id").eq("slug", DEMO_TENANT_SLUG).single();
  if (branch.error) throw branch.error;
  const { error } = await admin
    .from("ai_usage_events")
    .insert({ location_id: branch.data.id, feature: "e2e_limit", model: "e2e", cost_pence: 5000 });
  if (error) throw error;
  await page.addInitScript((v) => localStorage.setItem("whats-new-seen", v), latestRelease().version);

  await page.goto("/staff/settings/billing");
  await expect(page.getByRole("progressbar", { name: "AI tools used this month" })).toHaveAttribute("aria-valuenow", "100");
  await expect(page.getByText("The AI tools are paused; everything else works as normal.")).toBeVisible();

  const res = await page.request.post("/api/support/assist", { data: { question: "How do I add a customer?" } });
  expect(res.status()).toBe(429);
  expect((await res.json()).error).toMatch(/used all of this month's AI.*raise a ticket/);
});
