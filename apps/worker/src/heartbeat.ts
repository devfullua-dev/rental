// Пульс воркера для healthcheck контейнера: після кожної успішної звірки з PostgreSQL у файл пишеться час.
// Healthcheck вважає воркер живим, поки запис свіжий (див. apps/worker/Dockerfile). Збій запису не зупиняє
// роботу воркера — він видно в логах (warn), а healthcheck з часом покаже unhealthy.
import { rename, writeFile } from "node:fs/promises";
import type { Logger } from "pino";
import type { Clock } from "./clock/clock.ts";

export interface Heartbeat {
  beat: () => Promise<void>;
}

export const createHeartbeat = (path: string, clock: Clock, logger: Pick<Logger, "warn">): Heartbeat => ({
  beat: async () => {
    // Атомарно: тимчасовий файл + rename, щоб healthcheck ніколи не прочитав напівзаписаний рядок.
    const tmp = `${path}.tmp`;
    try {
      await writeFile(tmp, clock.now().toISOString(), "utf8");
      await rename(tmp, path);
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err), path }, "heartbeat write failed");
    }
  },
});
