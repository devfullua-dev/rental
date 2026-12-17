import { defineConfig } from "vitest/config";

/** Інтеграційні тести з контейнерами: файли по черзі, щоб не перевантажувати Docker. */
const INTEGRATION = new Set(["packages/db", "apps/api", "apps/worker"]);
const UNIT_PROJECTS = ["packages/contracts", "packages/domain", "apps/web", "scripts"];

export default defineConfig({
  test: {
    projects: [...UNIT_PROJECTS, ...INTEGRATION].map((dir) => ({
      extends: true,
      // NestJS потребує застарілих (legacy) декораторів; метадані типів не потрібні — DI через явні @Inject.
      ...(dir.startsWith("apps/api") || dir.startsWith("apps/worker") ? { oxc: { decorator: { legacy: true } } } : {}),
      test: {
        name: dir,
        include: [`${dir}/{src,test}/**/*.test.ts`],
        ...(INTEGRATION.has(dir) ? { fileParallelism: false, testTimeout: 240_000, hookTimeout: 240_000 } : {}),
      },
    })),
    passWithNoTests: false,
    // Файли по черзі в усіх проєктах: контейнери різних проєктів не стартують одночасно (без гонок за ресурси Docker).
    fileParallelism: false,
    coverage: {
      provider: "v8",
      // ТЗ: у packages/domain покриття рядків не нижче 90%.
      include: ["packages/domain/src/**/*.ts"],
      thresholds: { lines: 90 },
      reporter: ["text-summary", "text"],
    },
  },
});
