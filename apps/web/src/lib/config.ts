import "server-only";
// Конфігурація web: перевіряється Zod при першому зверненні. process.env — лише тут.
import { z } from "zod";

const WebConfig = z.object({
  API_URL: z.url({ protocol: /^https?$/ }),
  COOKIE_SECURE: z.enum(["true", "false"]).transform((v) => v === "true"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]),
});
export type WebConfig = z.infer<typeof WebConfig>;

let cached: WebConfig | undefined;

export const webConfig = (): WebConfig => {
  if (!cached) {
    const parsed = WebConfig.safeParse({ API_URL: process.env.API_URL, COOKIE_SECURE: process.env.COOKIE_SECURE, LOG_LEVEL: process.env.LOG_LEVEL });
    if (!parsed.success) throw new Error(`Некоректна конфігурація web: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
    cached = parsed.data;
  }
  return cached;
};
