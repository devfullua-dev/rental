// Конфігурація воркера: читається з середовища й перевіряється схемою Zod при старті. Усі змінні обов'язкові.
import { isAbsolute } from "node:path";
import { z } from "zod";

const int = (min: number, max: number) => z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(min).max(max));

export const WorkerConfig = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DB_POOL_SIZE: int(1, 100),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]),
  WORKER_CONCURRENCY: int(1, 64),
  /** Як часто звіряти стан з PostgreSQL (відновлення після простою чи FLUSHALL). */
  RECONCILE_INTERVAL_SECONDS: int(1, 3_600),
  /** Скільки чекати доставки уведомлення через чергу, перш ніж доставити з outbox. */
  OUTBOX_GRACE_SECONDS: int(0, 3_600),
  RECONCILE_BATCH: int(1, 10_000),
  /** Файл пульсу для healthcheck контейнера: оновлюється після кожної успішної звірки. */
  HEALTH_FILE: z.string().refine(isAbsolute, "очікується абсолютний шлях"),
});
export type WorkerConfig = z.infer<typeof WorkerConfig>;

export const loadWorkerConfig = (env: Record<string, string | undefined> = process.env): WorkerConfig => {
  const parsed = WorkerConfig.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Некоректна конфігурація воркера: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return parsed.data;
};
