import path from "node:path";
import { defineConfig } from "vitest/config";

// Database tests: run against a LOCAL Supabase stack (supabase start + db reset
// + npm run help:seed). Kept out of the unit config so `npm run test:run`
// never needs a database.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    include: ["supabase/tests/**/*.db.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
