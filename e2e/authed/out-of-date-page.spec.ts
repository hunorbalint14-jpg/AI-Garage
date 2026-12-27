import { test, expect } from "@playwright/test";

// A tab left open across a deploy posts an action id the server doesn't have.
// Rewriting the id on the way out gets the server's real answer to that.
test("an out-of-date sign-in page asks for a refresh", async ({ page }) => {
  await page.route("**/login", async (route) => {
    const headers = route.request().headers();
    if (!headers["next-action"]) return route.continue();
    await route.continue({ headers: { ...headers, "next-action": "60" + "ab".repeat(20) } });
  });
  const interactive = page.waitForRequest("**/api/collect");
  await page.goto("/login");
  await interactive;
  await page.fill("#email", "someone@example.test");
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(page.getByText("This page is out of date")).toBeVisible();

  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Refresh" }).click()]);
  await expect(page.getByRole("button", { name: "Email me a link" })).toBeEnabled();
});
