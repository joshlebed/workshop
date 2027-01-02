import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    globalSetup: ["./src/test/testDbSnapshots.ts"],
    setupFiles: ["./src/test-setup.ts"],
  },
});
