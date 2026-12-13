import { test, expect } from "@playwright/test";
import { STAFF_STATE, CUSTOMER_STATE, OTHER_TENANT_ORIGIN } from "./helpers";

// smith-motors sessions must not carry over to another organisation's
// subdomain. green-auto comes from supabase/seed.sql and has no staff.
test.describe("smith-motors staff on green-auto", () => {
  test.use({ storageState: STAFF_STATE });

  test("is not let into green-auto's staff portal", async ({ page }) => {
    await page.goto(`${OTHER_TENANT_ORIGIN}/staff/customers`);
    // Cookies are host-scoped, so the most likely outcome is the login page;
    // either way no smith-motors customer may render here.
    await expect(page.getByText("Charlie Customer")).toHaveCount(0);
  });
});

test.describe("smith-motors customer on green-auto", () => {
  test.use({ storageState: CUSTOMER_STATE });

  test("does not see their smith-motors vehicles", async ({ page }) => {
    await page.goto(`${OTHER_TENANT_ORIGIN}/dashboard`);
    await expect(page.getByText(/Charlie/)).toHaveCount(0);
  });
});
