import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["src/**/*.test.ts", "plugin/**/*.test.ts"], globals: false },
});
