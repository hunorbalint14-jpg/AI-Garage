import { test, expect } from "@playwright/test";
import { STAFF_STATE, CRASH_TEXT, watchForCrashes } from "./helpers";

test.use({ storageState: STAFF_STATE });

// Every top-level staff section renders for the seeded owner: no redirect to
// login, no error boundary, no uncaught client error. Catches regressions like
// the #676–#695 security sweep breaking a page's data access or gating.
const SECTIONS = [
  "/staff",
  "/staff/jobs",
  "/staff/bookings",
  "/staff/bookings/new",
  "/staff/customers",
  "/staff/customers/new",
  "/staff/quotes",
  "/staff/quotes/new",
  "/staff/invoices",
  "/staff/finance",
  "/staff/revenue",
  "/staff/reports",
  "/staff/reminders",
  "/staff/campaigns",
  "/staff/automations",
  "/staff/win-back",
  "/staff/plans",
  "/staff/services",
  "/staff/products",
  "/staff/purchase-orders",
  "/staff/suppliers",
  "/staff/bays",
  "/staff/courtesy-cars",
  "/staff/fleet",
  "/staff/tyre-care",
  "/staff/deferred",
  "/staff/receptionist",
  "/staff/notifications",
  "/staff/staff-members",
  "/staff/audit-log",
  "/staff/settings",
  "/staff/settings/team-roles",
  "/staff/settings/billing",
  "/staff/go-live",
  "/staff/support",
  "/staff/account",
  "/staff/whats-new",
];

for (const path of SECTIONS) {
  test(`staff section renders: ${path}`, async ({ page }) => {
    const errors = watchForCrashes(page);
    const res = await page.goto(path);
    expect(res?.status(), `HTTP status for ${path}`).toBeLessThan(400);
    await expect(page).not.toHaveURL(/\/staff\/login/);
    await expect(page.locator("body")).not.toContainText(CRASH_TEXT);
    expect(errors, `client errors on ${path}`).toEqual([]);
  });
}

// With a real sign-in: the proxy tells the page when the 12 hours end, and the
// open page reloads itself then, once. (The server's clock hasn't moved, so
// here it lands back on /staff rather than on the sign-in page.)
test("an open page reloads itself at the 12-hour limit", async ({ page }) => {
  await page.clock.install();
  // The page-view beacon goes out once the page is interactive, which is also
  // when the timer starts. "load" alone fires earlier.
  const interactive = page.waitForRequest("**/api/collect");
  await page.goto("/staff");
  await interactive;
  let loads = 0;
  page.on("load", () => loads++);
  await page.clock.fastForward("12:00:01");
  await expect.poll(() => loads).toBe(1);
  await page.clock.runFor(5_000);
  expect(loads).toBe(1);
});

// The shell is one screen high and scrolls inside. Printed like that, a long
// customer statement stops at the bottom of the first sheet, menu included.
test("a printed page has no menu and is not cut off", async ({ page }) => {
  await page.goto("/staff/reports");
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("navigation")).toHaveCount(0);
  const clippedBy = await page.locator("main").evaluate((el) => {
    const clips: string[] = [];
    for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
      if (getComputedStyle(e).overflowY !== "visible") clips.push(e.tagName);
    }
    return clips;
  });
  expect(clippedBy).toEqual([]);
});

test("inviting staff opens in view, and Escape goes back to the button", async ({ page }) => {
  await page.goto("/staff/staff-members");
  const invite = page.getByRole("button", { name: "Invite team member" });
  const dialog = page.getByRole("dialog", { name: "Invite team member" });
  // The click does nothing until the page's code has loaded.
  await expect(async () => {
    if (!(await dialog.isVisible())) await invite.click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(page.getByLabel("Email address")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(invite).toBeFocused();
});
