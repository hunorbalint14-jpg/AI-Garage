import { test, expect } from "@playwright/test";
import { CREDS, ROOT_ORIGIN, TENANT_ORIGIN } from "./helpers";

test("a refused registration keeps what the customer typed", async ({ page }) => {
  await page.goto(`${TENANT_ORIGIN}/register`);
  await page.getByLabel("Full name").fill("Sam Driver");
  await page.getByLabel("Email").fill(CREDS.customerEmail);
  await page.getByLabel("Phone (optional)").fill("07700 900123");
  await page.getByLabel("Password", { exact: true }).fill(CREDS.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "sign in instead" })).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("Sam Driver");
  await expect(page.getByLabel("Phone (optional)")).toHaveValue("07700 900123");
});

test("a refused garage sign-up keeps what the owner typed", async ({ page }) => {
  await page.goto(`${ROOT_ORIGIN}/signup`);
  await page.getByLabel("Business name").fill("Test Garage");
  await page.getByLabel("Your name").fill("Sam Owner");
  // Refused before anything is created: a reserved example domain has no mail server.
  await page.getByLabel("Email").fill("sam@garage.invalid");
  await page.getByLabel("Password", { exact: true }).fill(CREDS.password);
  await page.getByRole("button", { name: "Create garage" }).click();
  await expect(page.locator("form").getByRole("alert")).toBeVisible();
  await expect(page.getByLabel("Business name")).toHaveValue("Test Garage");
  await expect(page.getByLabel("Your name")).toHaveValue("Sam Owner");
});

test("a wrong password says so in plain words, and Show reveals what was typed", async ({ page }) => {
  await page.goto(`${TENANT_ORIGIN}/staff/login`);
  await page.getByLabel("Email").fill(`nobody-${Date.now()}@e2e.example`);
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("not-the-password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("don't match");
});

test("staff who forget a password come back to the staff sign-in", async ({ page }) => {
  for (const origin of [TENANT_ORIGIN, ROOT_ORIGIN]) {
    await page.goto(`${origin}/staff/login`);
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await page.getByRole("link", { name: "Back to sign in" }).click();
    await expect(page).toHaveURL(`${origin}/staff/login`);
  }
});

test("the main site has no customer sign-in", async ({ page }) => {
  await page.goto(`${ROOT_ORIGIN}/login?error=handoff-failed`);
  await expect(page).toHaveURL(/\/staff\/login/);
  await expect(page.getByText(/That link didn't work/)).toBeVisible();
});
