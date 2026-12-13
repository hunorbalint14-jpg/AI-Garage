import { test, expect } from "@playwright/test";
import { cronSecret, ROOT_ORIGIN } from "./helpers";

// Every cron route is a public URL gated only by the bearer secret
// (src/lib/cron/auth.ts). Without it: refused. With it: runs without a 5xx
// even when every third-party integration is unconfigured.
const CRONS = [
  "tick",
  "quote-expiry",
  "uptime",
  "golden-path",
  "mot-delta",
  "mot-reconcile",
  "reminders",
  "digest",
  "dunning",
  "review-requests",
  "booking-confirmations",
  "deferred-followups",
  "tyre-care",
  "trial-ending",
  "activation",
  "overage-reconcile",
  "accounting-backfill",
  "traffic-rollup",
];

for (const job of CRONS) {
  test(`cron/${job} refuses a missing or wrong secret`, async ({ request }) => {
    const none = await request.get(`${ROOT_ORIGIN}/api/cron/${job}`);
    expect(none.status()).toBe(401);
    const wrong = await request.get(`${ROOT_ORIGIN}/api/cron/${job}`, {
      headers: { authorization: "Bearer wrong" },
    });
    expect(wrong.status()).toBe(401);
  });
}

// These two talk to DVSA and deliberately fail loud (5xx) when it isn't
// configured, so /admin/health alerts. Locally that is the expected answer.
const NEEDS_DVSA = new Set(["mot-delta", "mot-reconcile"]);
const dvsaConfigured = !!(process.env.DVSA_API_KEY || process.env.DVSA_MOT_API_KEY);

for (const job of CRONS) {
  test(`cron/${job} runs with the secret`, async ({ request }) => {
    const secret = cronSecret();
    test.skip(!secret, "CRON_SECRET not set");
    const res = await request.get(`${ROOT_ORIGIN}/api/cron/${job}`, {
      headers: { authorization: `Bearer ${secret}` },
      timeout: 120_000,
    });
    const body = await res.text();
    if (NEEDS_DVSA.has(job) && !dvsaConfigured) {
      expect(body).toMatch(/DVSA API key not configured/);
      return;
    }
    expect(res.status(), body).toBeLessThan(500);
  });
}
