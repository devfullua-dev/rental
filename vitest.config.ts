import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/*", "apps/*", "scripts"].map((glob) => ({
      extends: true,
      test: { name: glob, include: [`${glob}/{src,test}/**/*.test.ts`] },
    })),
    passWithNoTests: false,
    coverage: {
      provider: "v8",
      // ТЗ: у packages/domain покриття рядків не нижче 90%.
      include: ["packages/domain/src/**/*.ts"],
      thresholds: { lines: 90 },
      reporter: ["text-summary", "text"],
    },
  },
});
