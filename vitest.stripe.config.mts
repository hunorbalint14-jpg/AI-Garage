import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Calls Stripe's real API in test mode (stripe-contract/). Only reads
// STRIPE_TEST_SECRET_KEY from the environment, never .env.local, which may
// hold a live key. Run with `npm run test:stripe`.
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: {
      "server-only": fileURLToPath(new URL("./vitest.server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["stripe-contract/**/*.contract.ts"],
    env: { STRIPE_SECRET_KEY: process.env.STRIPE_TEST_SECRET_KEY || "missing" },
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
