// Єдиний модуль, що ставить задачі BullMQ. Імена — з каталогу contracts, дані перевіряються схемою.
// Redis — не джерело правди: якщо постановка не вдалася, воркер відновить усе з PostgreSQL.
import { JOBS, type JobName, QUEUE_NAME, jobId } from "@rental/contracts";
import { API_CACHE_TAG, BULL_PREFIX, type BullConnection, type CacheStore, type Effects } from "@rental/db";
import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import { createHash } from "node:crypto";
import type { Clock } from "../clock/clock.ts";
import { CACHE, CLOCK, QUEUE } from "../tokens.ts";

/** Скільки чекати Redis при постановці, щоб недоступний Redis не гальмував бронювання. */
const ENQUEUE_TIMEOUT_MS = 2_000;

const keyOf = (raw: string) => createHash("sha256").update(raw).digest("hex").slice(0, 40);

export interface QueueHandle {
  queue: Queue;
  /** Власне підключення черги: його стан перевіряється перед постановкою. */
  connection: BullConnection;
}

export const createQueue = (connection: BullConnection): QueueHandle => ({
  connection,
  queue: new Queue(QUEUE_NAME, {
    connection,
    prefix: BULL_PREFIX,
    defaultJobOptions: {
      attempts: 8,
      backoff: { type: "exponential", delay: 1_000 },
      // TTL для записів задач: завершені й остаточно зіпсовані не живуть у Redis вічно.
      removeOnComplete: { age: 3_600 },
      removeOnFail: { age: 7 * 24 * 3_600 },
    },
  }),
});

@Injectable()
export class JobQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(JobQueueService.name);

  constructor(
    @Inject(QUEUE) private readonly handle: QueueHandle,
    @Inject(CACHE) private readonly cache: CacheStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private async add<N extends JobName>(name: N, data: unknown, key: string, delayMs = 0): Promise<void> {
    const payload = JOBS[name].parse(data);
    if (this.handle.connection.status !== "ready") throw new Error(`redis: ${this.handle.connection.status}`);
    await Promise.race([
      this.handle.queue.add(name, payload, { jobId: jobId(name, key), delay: Math.max(0, delayMs) }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("redis: timeout")), ENQUEUE_TIMEOUT_MS)),
    ]);
  }

  /**
   * Після коміту: точково скинути кеш api і поставити задачі. Збій Redis логується, але не ламає запит.
   * Кеш api (база каталогу й модель) змінює лише ремонт — кількість справних одиниць (теги `catalog-base`, `model:*`).
   * Решту тегів ефектів (`catalog`, `availability:*`) скидає кеш Next.js у Server Actions.
   */
  async dispatch(effects: Effects, requestId: string): Promise<void> {
    await this.cache.invalidateTags(effects.invalidate.filter((t) => API_CACHE_TAG.test(t)));
    const now = this.clock.now().getTime();
    const tasks: Promise<void>[] = [
      ...effects.notifications.map((n) => this.add("notification.deliver", { ...n, requestId }, keyOf(n.dedupeKey))),
      ...effects.jobs.map((j) => this.add(j.name, { ...j.data, requestId }, j.key, j.runAt.getTime() - now)),
      ...effects.released.map((r) => this.add("waitlist.offer-released", { ...r, requestId }, keyOf(`${r.locationId}:${r.modelId}:${requestId}`))),
    ];
    const results = await Promise.allSettled(tasks);
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length > 0) {
      this.logger.warn({ failed: failed.length, reason: String((failed[0] as PromiseRejectedResult).reason) }, "jobs not enqueued; worker will recover them from PostgreSQL");
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.handle.queue.close();
  }
}
