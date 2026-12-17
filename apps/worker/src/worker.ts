// Процес-воркер: виконує задачі BullMQ і періодично звіряє стан з PostgreSQL.
import { QUEUE_NAME } from "@rental/contracts";
import { BULL_PREFIX, createBullConnection, createDb, safeErrorFields } from "@rental/db";
import { UnrecoverableError, Worker } from "bullmq";
import type { DestinationStream } from "pino";
import type { Clock } from "./clock/clock.ts";
import type { WorkerConfig } from "./config/env.ts";
import { type HandlerDeps, runJob } from "./handlers.ts";
import { createHeartbeat } from "./heartbeat.ts";
import { createLogger, withRequestId } from "./logger.ts";
import { createJobTimers } from "./job-timers.ts";
import { type ReconcileReport, reconcileOnce } from "./reconciler.ts";

export interface WorkerDeps {
  config: WorkerConfig;
  clock: Clock;
  logStream?: DestinationStream;
}

export interface WorkerApp {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  reconcile: () => Promise<ReconcileReport>;
}

export const createWorkerApp = (deps: WorkerDeps): WorkerApp => {
  const logger = createLogger(deps.config.LOG_LEVEL, deps.logStream);
  const dbHandle = createDb({ url: deps.config.DATABASE_URL, maxConnections: deps.config.DB_POOL_SIZE });
  const handlerDeps: HandlerDeps = { db: dbHandle.db, clock: deps.clock, logger };
  const timers = createJobTimers(
    (job, requestId) => withRequestId(requestId, () => runJob(handlerDeps, job.name, { ...job.data, requestId })),
    deps.clock,
    (err, job) => logger.warn({ job: job.name, key: job.key, err: safeErrorFields(err) }, "timer job failed; reconcile will retry"),
  );
  handlerDeps.timers = timers;
  const connection = createBullConnection(deps.config.REDIS_URL).on("error", (err) => logger.warn({ err: err.message }, "redis unavailable"));
  const heartbeat = createHeartbeat(deps.config.HEALTH_FILE, deps.clock, logger);
  const opts = { batch: deps.config.RECONCILE_BATCH, outboxGraceSeconds: deps.config.OUTBOX_GRACE_SECONDS };

  const worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      const requestId = typeof job.data?.requestId === "string" ? job.data.requestId : "unknown";
      await withRequestId(requestId, async () => {
        logger.info({ job: job.name, jobId: job.id }, "job started");
        await runJob(handlerDeps, job.name, job.data);
        logger.info({ job: job.name, jobId: job.id }, "job done");
      });
    },
    { connection, prefix: BULL_PREFIX, concurrency: deps.config.WORKER_CONCURRENCY, autorun: false },
  );
  worker.on("failed", (job, err) => {
    const requestId = typeof job?.data?.requestId === "string" ? job.data.requestId : "unknown";
    void withRequestId(requestId, async () => {
      // Остаточна помилка видна оператору (level error), проміжна — warn із номером спроби.
      const final = !job || err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
      logger[final ? "error" : "warn"]({ job: job?.name, jobId: job?.id, attempt: job?.attemptsMade, err: safeErrorFields(err) }, final ? "job failed permanently" : "job failed, will retry");
    });
  });
  worker.on("error", (err) => logger.warn({ err: err.message }, "worker error"));

  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  let running: Promise<unknown> = Promise.resolve();

  const reconcile = async () => {
    const report = await reconcileOnce(handlerDeps, opts);
    if (Object.values(report).some((v) => v > 0)) logger.info({ report }, "reconciled");
    return report;
  };

  const loop = async () => {
    if (stopped) return;
    // Пульс — лише після успішної звірки: якщо PostgreSQL недоступний, healthcheck з часом покаже unhealthy.
    running = reconcile().then(heartbeat.beat, (err: unknown) => logger.error({ err: safeErrorFields(err) }, "reconcile failed"));
    await running;
    if (!stopped) timer = setTimeout(() => void loop(), deps.config.RECONCILE_INTERVAL_SECONDS * 1_000);
  };

  return {
    start: async () => {
      logger.info("worker starting");
      // Спершу — звірка: усе пропущене за час простою виконується одразу.
      await loop();
      void worker.run();
    },
    stop: async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      await running;
      await timers.stop();
      await worker.close();
      connection.disconnect();
      await dbHandle.close();
      logger.info("worker stopped");
    },
    reconcile,
  };
};
