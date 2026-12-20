import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

// Real-model persona runs of the setup copilot (scripts/setup-copilot-personas).
// Calls the Anthropic API and needs a LOCAL Supabase stack in .env.local, so
// it's kept out of the unit and db configs. Run with `npm run test:personas`.
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: {
      "server-only": fileURLToPath(new URL("./vitest.server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["scripts/setup-copilot-personas/*.personas.ts"],
    env: loadEnv("development", process.cwd(), ""),
    testTimeout: 20 * 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
