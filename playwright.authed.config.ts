import { defineConfig, devices } from "@playwright/test";
import { FAKE_ANTHROPIC_URL, TENANT_ORIGIN } from "./e2e/authed/helpers";

// Optional overrides for sandboxed machines: a preinstalled Chromium when the
// pinned build isn't downloaded, and extra flags (e.g. --no-proxy-server when
// an HTTP proxy would otherwise swallow *.localtest.me websocket upgrades).
const launchOptions = {
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
  ...(process.env.PLAYWRIGHT_LAUNCH_ARGS ? { args: process.env.PLAYWRIGHT_LAUNCH_ARGS.split(" ") } : {}),
};

// Seeded, authenticated E2E against a LOCAL Supabase stack.
//
//   supabase start && supabase db reset && npm run help:seed
//   npm run test:e2e:authed
//
// Needs the demo tenant from `npm run help:seed` (smith-motors) and the core
// env in .env.local (see docs/local-testing.md). No third-party keys: every
// spec here runs with integrations unconfigured.
export default defineConfig({
  testDir: "e2e/authed",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  timeout: 60_000,
  // The dev server builds each page the first time it is opened. On a slow CI
  // machine that takes about five seconds, which is the default wait.
  expect: { timeout: 15_000 },
  use: {
    baseURL: TENANT_ORIGIN,
    trace: "retain-on-failure",
    launchOptions,
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "authed",
      testMatch: /.*\.spec\.ts/,
      dependencies: ["setup"],
      use: {
        ...devices["Desktop Chrome"],
        launchOptions,
      },
    },
  ],
  webServer: {
    command: "npm run dev",
    url: TENANT_ORIGIN + "/staff/login",
    reuseExistingServer: !process.env.CI,
    env: {
      ...(process.env as Record<string, string>),
      DEMO_MOT_FIXTURES: "1",
      // AI calls go to the stand-in that job-documents.spec.ts starts, never
      // to the real API.
      ANTHROPIC_BASE_URL: FAKE_ANTHROPIC_URL,
      ANTHROPIC_API_KEY: "e2e-not-a-real-key",
    },
    timeout: 180_000,
  },
});
