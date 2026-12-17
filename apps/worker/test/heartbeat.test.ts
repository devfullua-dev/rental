// Пульс воркера для healthcheck: пише час з годинника атомарно, збій запису не кидає, а видно в логах.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadWorkerConfig } from "../src/config/env.ts";
import { createHeartbeat } from "../src/heartbeat.ts";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "heartbeat-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const silent = () => {
  const warnings: unknown[] = [];
  return { warnings, logger: { warn: (...args: unknown[]) => void warnings.push(args) } as never };
};

describe("heartbeat", () => {
  it("пише час з годинника і перезаписує його при наступному пульсі", async () => {
    let now = new Date("2026-06-15T10:00:00Z");
    const file = join(dir, "beat");
    const { logger, warnings } = silent();
    const hb = createHeartbeat(file, { now: () => now }, logger);
    await hb.beat();
    expect(await readFile(file, "utf8")).toBe("2026-06-15T10:00:00.000Z");
    now = new Date("2026-06-15T10:00:30Z");
    await hb.beat();
    expect(await readFile(file, "utf8")).toBe("2026-06-15T10:00:30.000Z");
    expect(warnings).toHaveLength(0);
  });

  it("збій запису не кидає виняток, а логується як warn", async () => {
    const { logger, warnings } = silent();
    const hb = createHeartbeat(join(dir, "no-such-dir", "beat"), { now: () => new Date("2026-06-15T10:00:00Z") }, logger);
    await expect(hb.beat()).resolves.toBeUndefined();
    expect(warnings).toHaveLength(1);
  });
});

describe("HEALTH_FILE у конфігурації воркера", () => {
  const base = {
    DATABASE_URL: "postgres://u:p@db:5432/x", DB_POOL_SIZE: "4", REDIS_URL: "redis://redis:6379", LOG_LEVEL: "info",
    WORKER_CONCURRENCY: "2", RECONCILE_INTERVAL_SECONDS: "30", OUTBOX_GRACE_SECONDS: "60", RECONCILE_BATCH: "100",
  };

  it("обов'язковий: без нього старт падає явною помилкою", () => {
    expect(() => loadWorkerConfig(base)).toThrow(/HEALTH_FILE/);
  });

  it("лише абсолютний шлях", () => {
    expect(() => loadWorkerConfig({ ...base, HEALTH_FILE: "tmp/beat" })).toThrow(/HEALTH_FILE/);
    expect(loadWorkerConfig({ ...base, HEALTH_FILE: join(dir, "beat") }).HEALTH_FILE).toBe(join(dir, "beat"));
  });
});
