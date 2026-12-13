import { test, expect } from "@playwright/test";
import { CUSTOMER_STATE, CRASH_TEXT, watchForCrashes } from "./helpers";

test.use({ storageState: CUSTOMER_STATE });

const PAGES = [
  "/dashboard",
  "/dashboard/book",
  "/dashboard/history",
  "/dashboard/quotes",
  "/dashboard/plans",
  "/dashboard/documents",
  "/dashboard/account",
  "/dashboard/settings",
];

for (const path of PAGES) {
  test(`customer page renders: ${path}`, async ({ page }) => {
    const errors = watchForCrashes(page);
    const res = await page.goto(path);
    expect(res?.status()).toBeLessThan(400);
    await expect(page).not.toHaveURL(/\/login/);
    await expect(page.locator("body")).not.toContainText(CRASH_TEXT);
    expect(errors).toEqual([]);
  });
}

test("customer cannot open the staff portal", async ({ page }) => {
  await page.goto("/staff");
  await expect(page).toHaveURL(/\/staff\/login|\/dashboard|\/login/);
  await expect(page.getByRole("heading", { name: /jobs board|today/i })).toHaveCount(0);
});
