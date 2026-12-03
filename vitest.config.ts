import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    include: ["tests/**/*.test.ts", "apps/**/*.test.ts"],
    exclude: [
      "tests/**/*.integration.test.ts",
      "apps/**/*.integration.test.ts",
      "apps/**/node_modules/**",
      // These exercise the old TypeScript backend (apps/backend/src), which is no longer
      // deployed and whose Hono dependency was only present by accident (DEBT-01 in
      // docs/audit/INITIAL_AUDIT.md). Access control of the real backend is covered by
      // apps/backend/tests/test_access_control.py and friends (pytest).
      "tests/access-control.test.ts",
      "tests/read-queries-contracts.test.ts",
      "apps/backend/tests/classes.test.ts",
    ],
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "./apps/frontend/src"),
    },
  },
});
