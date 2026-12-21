import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { CREDS, TENANT_ORIGIN, localEnv } from "./helpers";

// The customer "Email link" sign-in against real Supabase auth. The email needs
// a Resend key, so the test mints the link the way lib/sign-in-link does.
const admin = () =>
  createClient(localEnv("NEXT_PUBLIC_SUPABASE_URL"), localEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

async function mintLink(email: string): Promise<string> {
  const known = await admin().auth.admin.generateLink({ type: "recovery", email });
  expect(known.error).toBeNull();
  const { data, error } = await admin().auth.admin.generateLink({ type: "magiclink", email });
  expect(error).toBeNull();
  const hash = encodeURIComponent(data.properties!.hashed_token);
  return `${TENANT_ORIGIN}/auth/handoff?token_hash=${hash}&next=%2Fdashboard&intent=signin`;
}

test("an emailed link signs a customer in from a fresh browser, once", async ({ page, browser }) => {
  const link = await mintLink(CREDS.customerEmail);
  await page.goto(link);
  await expect(page.getByText(CREDS.customerEmail)).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/dashboard/);

  const other = await browser.newContext();
  const again = await other.newPage();
  await again.goto(link);
  await again.getByRole("button", { name: "Continue" }).click();
  await expect(again).toHaveURL(/\/login\?error=handoff-failed/);
  await expect(again.getByText(/That link didn't work/)).toBeVisible();
  await other.close();
});

test("an emailed link takes staff to the staff portal", async ({ page }) => {
  await page.goto(await mintLink(CREDS.staffEmail));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/staff/);
  await expect(page).not.toHaveURL(/\/login/);
});

test("the existence check doesn't create an account", async () => {
  const email = `nobody-${Date.now()}@e2e.example`;
  for (let i = 0; i < 2; i++) {
    const { error } = await admin().auth.admin.generateLink({ type: "recovery", email });
    expect(error?.code).toBe("user_not_found");
  }
});
