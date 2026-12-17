// Воркер на справжніх PostgreSQL і Redis: зупинений воркер і FLUSHALL — усе пропущене рівно один раз.
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import {
  type DbHandle, type FlowContext, confirmBooking, createBooking, createDb, createRedis, joinWaitlist, loadMyBookings,
  loadNotifications, redisReady, runMigrations, runSeed, cancelBooking, offerReleased,
} from "@rental/db";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerConfig } from "../src/config/env.ts";
import { runJob } from "../src/handlers.ts";
import { createLogger } from "../src/logger.ts";
import { type WorkerApp, createWorkerApp } from "../src/worker.ts";

const ANCHOR = new Date("2026-06-15T10:00:00Z");
const KYIV = "5eed0001-0000-4000-8000-000000000001";
const CANOE = "5eed0002-0000-4000-8000-000000000004";
const OLENA = "5eed0004-0000-4000-8000-000000000001";
const TARAS = "5eed0004-0000-4000-8000-000000000002";
const contact = { name: "Олена", phone: "+380671234567", email: "olena@example.com" };

let pg: StartedPostgreSqlContainer;
let redis: StartedRedisContainer;
let db: DbHandle;
let now = ANCHOR;
const clock = { now: () => now };
const logs: Record<string, unknown>[] = [];
let config: WorkerConfig;

const ctx = (requestId: string): FlowContext => ({ db: db.db, now, requestId, newId: randomUUID });
const request = (start: string, end: string) => ({
  idempotencyKey: randomUUID(), locationId: KYIV, target: { kind: "model" as const, modelId: CANOE }, interval: { startsAt: start, endsAt: end }, contact,
});
const notificationsOf = async (userId: string, bookingId: string) => (await loadNotifications(db.db, userId)).filter((n) => n.bookingId === bookingId);

beforeAll(async () => {
  [pg, redis] = await Promise.all([new PostgreSqlContainer("postgres:18-alpine").start(), new RedisContainer("redis:8-alpine").start()]);
  db = createDb({ url: pg.getConnectionUri(), maxConnections: 8 });
  await runMigrations(db.db);
  await runSeed(db.db, ANCHOR, "if-empty");
  config = {
    DATABASE_URL: pg.getConnectionUri(), DB_POOL_SIZE: 8, REDIS_URL: redis.getConnectionUrl(), LOG_LEVEL: "info",
    WORKER_CONCURRENCY: 4, RECONCILE_INTERVAL_SECONDS: 3_600, OUTBOX_GRACE_SECONDS: 0, RECONCILE_BATCH: 1_000,
    HEALTH_FILE: join(tmpdir(), `worker-heartbeat-${randomUUID()}`),
  };
}, 240_000);

afterAll(async () => {
  await db?.close();
  await Promise.all([pg?.stop(), redis?.stop()]);
});

const startWorker = async (): Promise<WorkerApp> => {
  const app = createWorkerApp({
    config, clock,
    logStream: new Writable({ write(chunk, _e, cb) { for (const l of String(chunk).split("\n").filter(Boolean)) logs.push(JSON.parse(l) as Record<string, unknown>); cb(); } }),
  });
  await app.start();
  return app;
};

describe("воркер зупинено, Redis очищено (FLUSHALL)", () => {
  it("авто-відміна і «не прийшов» виконуються після старту рівно один раз", async () => {
    // Поки воркер зупинений: бронь A не підтверджена, бронь B підтверджена й починається за годину.
    now = new Date("2026-06-15T10:30:00Z");
    const a = (await createBooking(ctx("trace-a"), OLENA, request("2026-08-01T07:00:00Z", "2026-08-02T07:00:00Z"))).booking;
    const b = (await createBooking(ctx("trace-b"), TARAS, request("2026-06-15T11:30:00Z", "2026-06-16T07:00:00Z"))).booking;
    await confirmBooking(ctx("trace-b"), TARAS, b.id);

    // Усі задачі в Redis зникають.
    const r = createRedis(redis.getConnectionUrl());
    await redisReady(r, 5_000);
    await r.flushall();
    r.disconnect();

    // Воркер стартує через 5 годин простою.
    now = new Date("2026-06-15T15:30:00Z");
    const worker = await startWorker();
    try {
      const mine = await loadMyBookings(db.db, OLENA, now);
      expect(mine.bookings.find((x) => x.id === a.id)).toMatchObject({ status: "cancelled", cancelReason: "unconfirmed" });
      expect((await loadMyBookings(db.db, TARAS, now)).bookings.find((x) => x.id === b.id)!.status).toBe("no-show");

      // Повторні й паралельні звірки та задачі з тими самими даними нічого не дублюють.
      await Promise.all([
        worker.reconcile(), worker.reconcile(),
        runJob({ db: db.db, clock, logger: createLogger("silent") }, "booking.expire-unconfirmed", { bookingId: a.id, requestId: "trace-a" }),
        runJob({ db: db.db, clock, logger: createLogger("silent") }, "booking.mark-no-show", { bookingId: b.id, requestId: "trace-b" }),
      ]);
      expect((await notificationsOf(OLENA, a.id)).map((n) => n.kind).sort()).toEqual(["booking-auto-cancelled", "booking-created"]);
      expect((await notificationsOf(TARAS, b.id)).map((n) => n.kind).sort()).toEqual(["booking-confirmed", "booking-created", "booking-no-show"]);
    } finally {
      await worker.stop();
    }
  });

  it("бронь простежується за requestId: від створення до авто-відміни й уведомлення", async () => {
    // Логи першого тесту: дії відновлення виконані з requestId, яким бронь було створено.
    const traced = logs.filter((l) => l.requestId === "trace-a").map((l) => l.msg);
    expect(traced).toEqual(expect.arrayContaining(["booking auto-cancelled (unconfirmed)", "notification delivered from outbox"]));
    expect(logs.filter((l) => l.requestId === "trace-b").map((l) => l.msg)).toContain("booking marked no-show");
    for (const line of logs) expect(typeof line.requestId).toBe("string");
    for (const line of logs) expect(line).not.toHaveProperty("hostname");
  });

  it("лист очікування: пропозиція відновлюється з бази після FLUSHALL і спливає рівно раз", async () => {
    now = new Date("2026-06-15T16:00:00Z");
    const holder = (await createBooking(ctx("trace-h"), OLENA, request("2026-09-01T07:00:00Z", "2026-09-02T07:00:00Z"))).booking;
    await joinWaitlist(ctx("trace-w"), TARAS, request("2026-09-01T07:00:00Z", "2026-09-02T07:00:00Z"));
    expect((await offerReleased(ctx("x"), KYIV, CANOE)).notifications).toEqual([]);
    // Відміна звільняє місце, але задача «запропонувати» губиться (воркер не працював, FLUSHALL).
    await cancelBooking(ctx("trace-c"), OLENA, holder.id);
    const worker = await startWorker();
    try {
      const [entry] = (await loadMyBookings(db.db, TARAS, now)).waitlist;
      expect(entry!.offer).toMatchObject({ status: "pending" });
      now = new Date("2026-06-15T16:31:00Z");
      await Promise.all([worker.reconcile(), worker.reconcile()]);
      const expired = (await loadNotifications(db.db, TARAS)).filter((n) => n.kind === "waitlist-offer-expired");
      expect(expired).toHaveLength(1);
    } finally {
      await worker.stop();
    }
  });

  it("регресія: збій одного запису не зупиняє звірку, у лозі — код помилки без параметрів запиту", async () => {
    // Без моків: справжня помилка PostgreSQL на одному записі (тригер відмовляє в оновленні цієї броні).
    now = new Date("2026-06-15T17:00:00Z");
    const bad = (await createBooking(ctx("trace-bad"), OLENA, request("2026-10-01T07:00:00Z", "2026-10-02T07:00:00Z"))).booking;
    const good = (await createBooking(ctx("trace-good"), TARAS, request("2026-10-05T07:00:00Z", "2026-10-06T07:00:00Z"))).booking;
    // Тестовий тригер (сирий SQL поза потоками застосунку): id броні — у тілі функції, без параметрів.
    await db.pool.query(`create function test_reject_booking() returns trigger language plpgsql as $$
      begin if old.id = '${bad.id}' then raise exception 'test: rejected'; end if; return new; end $$`);
    await db.pool.query("create trigger test_reject_booking before update on bookings for each row execute function test_reject_booking()");
    now = new Date("2026-06-15T19:30:00Z");
    const from = logs.length;
    const worker = await startWorker();
    try {
      expect((await loadMyBookings(db.db, TARAS, now)).bookings.find((x) => x.id === good.id)!.status).toBe("cancelled");
      expect((await loadMyBookings(db.db, OLENA, now)).bookings.find((x) => x.id === bad.id)!.status).toBe("created");
      const failed = logs.slice(from).filter((l) => l.msg === "reconcile item failed");
      expect(failed).toEqual([expect.objectContaining({ level: 50, kind: "auto-cancel", id: bad.id, err: expect.objectContaining({ pgCode: "P0001" }) })]);
      for (const pii of ["Failed query", "olena@example.com", "+380671234567"]) expect(JSON.stringify(failed)).not.toContain(pii);

      // Причину усунуто — наступна звірка доводить запис до кінцевого стану.
      await db.pool.query("drop trigger test_reject_booking on bookings; drop function test_reject_booking()");
      await worker.reconcile();
      expect((await loadMyBookings(db.db, OLENA, now)).bookings.find((x) => x.id === bad.id)!.status).toBe("cancelled");
    } finally {
      await db.pool.query("drop trigger if exists test_reject_booking on bookings; drop function if exists test_reject_booking()");
      await worker.stop();
    }
  });
});
