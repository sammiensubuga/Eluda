import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.mjs", "tests/**/*.test.ts"],
    globalSetup: ["./tests/setup/global-setup.ts"],
    // Integration tests share a single database, so test files run sequentially.
    fileParallelism: false,
  },
});
