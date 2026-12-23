import path from "node:path";
import fs from "node:fs";
import type { Page } from "@playwright/test";
import { DEMO_TENANT_SLUG, DEMO_PASSWORD, DEMO_STAFF, DEMO_CUSTOMER } from "../../scripts/demo-constants";

// Playwright runs from the repo root and loads this through its CJS transform,
// so paths come from cwd (same reasoning as e2e/screenshots/helpers.ts).
const REPO = process.cwd();

export const ROOT_DOMAIN = process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "localtest.me:3000";
export const TENANT_ORIGIN = `http://${DEMO_TENANT_SLUG}.${ROOT_DOMAIN}`;
export const OTHER_TENANT_ORIGIN = `http://green-auto.${ROOT_DOMAIN}`;
export const ROOT_ORIGIN = `http://${ROOT_DOMAIN}`;

export const FAKE_ANTHROPIC_PORT = 4010;
export const FAKE_ANTHROPIC_URL = `http://127.0.0.1:${FAKE_ANTHROPIC_PORT}`;

export const AUTH_DIR = path.join(REPO, "e2e/authed/.auth");
export const STAFF_STATE = path.join(AUTH_DIR, "staff.json");
export const CUSTOMER_STATE = path.join(AUTH_DIR, "customer.json");

export const CREDS = {
  staffEmail: DEMO_STAFF.email,
  customerEmail: DEMO_CUSTOMER.email,
  password: DEMO_PASSWORD,
};

// A variable as the dev server sees it: the process env, else .env.local.
export function localEnv(name: string): string {
  if (process.env[name]) return process.env[name];
  const p = path.join(REPO, ".env.local");
  if (!fs.existsSync(p)) return "";
  const m = new RegExp(`^${name}=(.*)$`, "m").exec(fs.readFileSync(p, "utf-8"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
}

export const cronSecret = () => localEnv("CRON_SECRET");

// Fails the test on anything that looks like a crashed render: Next's error
// boundary, the app's own error pages, or an uncaught page error.
export function watchForCrashes(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

export const CRASH_TEXT = /Application error|Something went wrong|Unhandled Runtime Error|Internal Server Error/i;
