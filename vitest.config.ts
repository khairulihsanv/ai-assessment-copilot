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
    ],
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "./apps/frontend/src"),
      // The old TypeScript backend (apps/backend/src, only used by legacy tests until Sesi 5) imports
      // this package. The frontend no longer depends on it (it pulled onnxruntime-node, which breaks installs).
      "@huggingface/transformers": resolve(__dirname, "./tests/mocks/empty.ts"),
    },
  },
});
