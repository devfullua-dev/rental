import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components: "use cache" + cacheTag/cacheLife; точкова інвалідація через updateTag у Server Actions.
  cacheComponents: true,
  partialPrefetching: true,
  // Самодостатня збірка для Docker. Корінь трасування — корінь монорепо, щоб у standalone потрапили пакети воркспейсу.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  // Пакет contracts публікується як TypeScript-джерела.
  transpilePackages: ["@rental/contracts"],
  poweredByHeader: false,
};

export default nextConfig;
