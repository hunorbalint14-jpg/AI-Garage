import { test, expect } from "@playwright/test";

test("Back goes to the step before, and a lost connection keeps what was typed", async ({ page, context }) => {
  await page.goto("/book");
  await page.getByRole("button", { name: /Continue/ }).click();
  await page.getByRole("button", { name: /MOT Test/ }).click();
  await expect(page.getByRole("heading", { name: "Choose a time" })).toBeFocused();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Choose a service" })).toBeFocused();
  await page.getByRole("button", { name: /MOT Test/ }).click();
  await page.getByRole("button", { name: "Later days" }).click();
  await page.getByRole("button", { name: /^\d\d:\d\d$/ }).first().click();
  await page.getByLabel("Full name").fill("Pat Test");
  await page.getByLabel("Email").fill("pat@example.com");
  await context.setOffline(true);
  await page.getByRole("button", { name: /^Confirm/ }).click();
  await expect(page.getByText(/The connection dropped/)).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("Pat Test");
});

test("a wrong booking link doesn't say the booking is confirmed", async ({ page }) => {
  await page.goto("/book/00000000-0000-0000-0000-000000000000/paid");
  await expect(page.getByRole("heading", { name: "We can't find this booking" })).toBeVisible();
});
