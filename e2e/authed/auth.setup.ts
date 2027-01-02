import { test as setup, expect } from "@playwright/test";
import fs from "node:fs";
import { AUTH_DIR, STAFF_STATE, CUSTOMER_STATE, CREDS, TENANT_ORIGIN } from "./helpers";

// Real sign-ins through the password forms; storage state is reused by every
// spec. Relies only on the users `npm run help:seed` creates.
setup.beforeAll(() => fs.mkdirSync(AUTH_DIR, { recursive: true }));

setup("staff signs in with a password", async ({ page }) => {
  await page.goto(`${TENANT_ORIGIN}/staff/login`);
  await page.fill("#email", CREDS.staffEmail);
  await page.fill("#password", CREDS.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // The seed gives the owner two branches, so they land on the chooser first.
  await page.waitForURL(/\/staff(\/select-branch)?$/, { timeout: 30_000 });
  if (page.url().includes("/staff/select-branch")) {
    await page.getByRole("button", { name: /Default/ }).first().click();
    await page.waitForURL(/\/staff$/, { timeout: 30_000 });
  }
  await expect(page).toHaveURL(/\/staff$/);
  await page.context().storageState({ path: STAFF_STATE });
});

setup("customer signs in with a password", async ({ page }) => {
  await page.goto(`${TENANT_ORIGIN}/login`);
  await page.getByRole("button", { name: "Password" }).click();
  await page.fill("#email", CREDS.customerEmail);
  await page.fill("#password", CREDS.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard", { timeout: 30_000 });
  await page.context().storageState({ path: CUSTOMER_STATE });
});
