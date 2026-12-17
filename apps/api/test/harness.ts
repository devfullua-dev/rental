// Справжні PostgreSQL і Redis (Testcontainers) + застосунок api на випадковому порту.
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { type DbHandle, createDb, runMigrations, runSeed } from "@rental/db";
import type { INestApplication } from "@nestjs/common";
import { Writable } from "node:stream";
import type { TestContext } from "vitest";
import { createApp } from "../src/bootstrap.ts";
import type { ApiConfig } from "../src/config/env.ts";

export const ANCHOR = new Date("2026-06-15T10:00:00Z");

export interface Harness {
  url: string;
  db: DbHandle;
  redis: StartedRedisContainer;
  logs: Record<string, unknown>[];
  rawLogs: string[];
  clock: { now: () => Date; set: (iso: string) => void };
  stop: () => Promise<void>;
}

export const startHarness = async (): Promise<Harness> => {
  const [pg, redis]: [StartedPostgreSqlContainer, StartedRedisContainer] = await Promise.all([
    new PostgreSqlContainer("postgres:18-alpine").start(),
    new RedisContainer("redis:8-alpine").start(),
  ]);
  const db = createDb({ url: pg.getConnectionUri(), maxConnections: 4 });
  await runMigrations(db.db);
  await runSeed(db.db, ANCHOR, "if-empty");
  let now = ANCHOR;
  const clock = { now: () => now, set: (iso: string) => void (now = new Date(iso)) };
  const logs: Record<string, unknown>[] = [];
  const rawLogs: string[] = [];
  const logStream = new Writable({
    write(chunk, _enc, cb) {
      for (const line of String(chunk).split("\n").filter(Boolean)) {
        rawLogs.push(line);
        logs.push(JSON.parse(line) as Record<string, unknown>);
      }
      cb();
    },
  });
  const config: ApiConfig = {
    PORT: 0, DATABASE_URL: pg.getConnectionUri(), DB_POOL_SIZE: 60, REDIS_URL: redis.getConnectionUrl(), LOG_LEVEL: "info",
    COOKIE_SECURE: false, SESSION_TTL_HOURS: 24, CACHE_TTL_SECONDS: 60, TRUST_PROXY: false,
  };
  const app: INestApplication = await createApp({ config, clock, logStream });
  await app.listen(0, "127.0.0.1");
  const url = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  return {
    url, db, redis, logs, rawLogs, clock,
    stop: async () => {
      await app.close();
      await db.close();
      await Promise.all([pg.stop(), redis.stop().catch(() => undefined)]);
    },
  };
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- відповіді в тестах перевіряються очікуваннями, а не типами.
type Json = Record<string, any>;

/** HTTP-клієнт з cookie-сесією і власним requestId. */
export const client = (h: Harness) => {
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown, requestId?: string) => {
    const res = await fetch(`${h.url}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(cookie && { cookie }), ...(requestId && { "x-request-id": requestId }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0]!;
    const text = await res.text();
    return { status: res.status, type: res.headers.get("content-type") ?? "", requestId: res.headers.get("x-request-id"), body: text ? (JSON.parse(text) as Json) : null };
  };
  return {
    get: (path: string, requestId?: string) => call("GET", path, undefined, requestId),
    post: (path: string, body?: unknown, requestId?: string) => call("POST", path, body ?? {}, requestId),
    login: async (userId: string) => call("POST", "/auth/session", { userId }),
  };
};

/** Діагностика нестабільних падінь: помилки сервера друкуються лише для тесту, що впав. */
export const dumpServerErrorsOnFailure = (ctx: TestContext, h: Harness | undefined): void => {
  if (h && ctx.task.result?.state === "fail") {
    console.error("server errors:", JSON.stringify(h.logs.filter((l) => (l.level as number) >= 50).slice(-5)));
  }
};
