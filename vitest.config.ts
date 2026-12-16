import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: ["packages/*", "apps/*", "scripts"].map((glob) => ({
      extends: true,
      test: { name: glob, include: [`${glob}/{src,test}/**/*.test.ts`] },
    })),
    passWithNoTests: false,
  },
});
