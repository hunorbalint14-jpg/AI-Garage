import { test as setup, expect } from "@playwright/test";
import fs from "node:fs";
import { AUTH_DIR, STAFF_STATE, CUSTOMER_STATE, CREDS, TENANT_ORIGIN } from "./helpers";

// Real sign-ins through the password forms; storage state is reused by every
// spec. Relies only on the users `npm run help:seed` creates.
setup.beforeAll(() => fs.mkdirSync(AUTH_DIR, { recursive: true }));

setup("staff signs in with a password", async ({ page }) => {
  // TEMPORARY diagnostics, removed before merge.
  const t0 = Date.now();
  const log = (...a: unknown[]) => console.log("[diag]", Date.now() - t0, ...a);
  page.on("framenavigated", (f) => log("nav", f.url()));
  page.on("console", (m) => log("console", m.type(), m.text().slice(0, 200)));
  page.on("pageerror", (e) => log("pageerror", e.message.slice(0, 200)));
  page.on("requestfailed", (r) => log("reqfailed", r.url().slice(0, 150), r.failure()?.errorText));
  page.on("request", (r) => r.method() === "POST" && log("POST", r.url().slice(0, 100), (r.postData() ?? "").length));
  page.on("response", (r) => (r.request().method() === "POST" || r.request().isNavigationRequest()) && log("resp", r.request().method(), r.status(), r.url().slice(0, 100)));
  const state = async (when: string) =>
    log(when, await page.evaluate(() => {
      const f = document.querySelector("form");
      return {
        url: location.href,
        ready: document.readyState,
        hydrated: !!f && Object.keys(f).some((k) => k.startsWith("__reactProps")),
        emailLength: document.querySelector<HTMLInputElement>("#email")?.value.length,
        text: document.body.innerText.slice(0, 400),
      };
    }));
  const beat = setInterval(() => void state("beat").catch((e) => log("beat failed", String(e).slice(0, 100))), 7000);
  page.on("close", () => clearInterval(beat));
  await page.goto(`${TENANT_ORIGIN}/staff/login`);
  await state("loaded");
  await page.fill("#email", CREDS.staffEmail);
  await page.fill("#password", CREDS.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await state("clicked").catch((e) => log("clicked", String(e).slice(0, 100)));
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
