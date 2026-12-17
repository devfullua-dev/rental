// Конфігурація api: читається з середовища і перевіряється схемою Zod при старті.
// process.env дозволено лише тут. Тихих значень за замовчуванням немає — кожна змінна обов'язкова.
import { z } from "zod";

const bool = z.enum(["true", "false"]).transform((v) => v === "true");
const int = (min: number, max: number) => z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(min).max(max));

export const ApiConfig = z.object({
  PORT: int(1, 65_535),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DB_POOL_SIZE: int(1, 200),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]),
  /** Secure-cookie: true у продакшені за HTTPS. */
  COOKIE_SECURE: bool,
  SESSION_TTL_HOURS: int(1, 24 * 90),
  /** TTL кешу каталогу й моделей у Redis (секунди). */
  CACHE_TTL_SECONDS: int(1, 3_600),
  /** Довіряти X-Forwarded-* від балансувальника. */
  TRUST_PROXY: bool,
});
export type ApiConfig = z.infer<typeof ApiConfig>;

export const loadApiConfig = (env: Record<string, string | undefined> = process.env): ApiConfig => {
  const parsed = ApiConfig.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Некоректна конфігурація api: ${issues}`);
  }
  return parsed.data;
};
