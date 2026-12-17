import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components вимкнено свідомо: динамічні частини в <Suspense> без JavaScript не показуються, а форми
  // мають повністю працювати без JS (ТЗ). Кеш — unstable_cache з тегами (src/lib/catalog-data.ts).
  // Самодостатня збірка для Docker. Корінь трасування — корінь монорепо, щоб у standalone потрапили пакети воркспейсу.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  // Пакет contracts публікується як TypeScript-джерела.
  transpilePackages: ["@rental/contracts"],
  poweredByHeader: false,
};

export default nextConfig;
