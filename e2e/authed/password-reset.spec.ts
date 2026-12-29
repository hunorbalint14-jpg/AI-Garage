import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { CRASH_TEXT, TENANT_ORIGIN, localEnv } from "./helpers";

// The emailed reset link against real Supabase auth. The email itself needs a
// Resend key, so the test mints the same link the email carries. Uses its own
// throwaway account: resetting a demo login would break the other specs.
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const url = localEnv("NEXT_PUBLIC_SUPABASE_URL");
const admin = () => createClient(url, localEnv("SUPABASE_SERVICE_ROLE_KEY"), options);

const NEW_PASSWORD = "N3w-Passw0rd-e2e!";
let userId = "";
let email = "";

test.beforeEach(async () => {
  email = `reset-${Date.now()}@e2e.example`;
  const { data, error } = await admin().auth.admin.createUser({ email, password: "Old-Passw0rd-e2e!", email_confirm: true });
  expect(error).toBeNull();
  userId = data.user!.id;
});

test.afterEach(async () => {
  if (userId) await admin().auth.admin.deleteUser(userId);
});

async function mintLink(): Promise<string> {
  const { data, error } = await admin().auth.admin.generateLink({ type: "recovery", email });
  expect(error).toBeNull();
  const hash = encodeURIComponent(data.properties!.hashed_token);
  return `${TENANT_ORIGIN}/auth/handoff?token_hash=${hash}&next=/reset-password&type=recovery`;
}

test("a reset link opened in a fresh browser sets a new password, once", async ({ page }) => {
  const link = await mintLink();
  await page.goto(link);
  await expect(page.getByText(email)).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/reset-password\?t=/);

  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByLabel("Confirm password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByText("Password updated")).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/dashboard");

  const anon = createClient(url, localEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"), options);
  const { error } = await anon.auth.signInWithPassword({ email, password: NEW_PASSWORD });
  expect(error).toBeNull();

  await page.goto(link);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Link invalid")).toBeVisible();
});

test("an older reset link says so and offers a new one", async ({ page }) => {
  const older = await mintLink();
  await mintLink();
  await page.goto(older);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Link invalid")).toBeVisible();
  await expect(page.getByRole("link", { name: "Request a new reset link" })).toBeVisible();
});

test("asking for a reset gives the same answer for an unknown address", async ({ page }) => {
  await page.goto(`${TENANT_ORIGIN}/forgot-password`);
  await page.getByLabel("Email").fill("nobody@e2e.example");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(CRASH_TEXT);
});
