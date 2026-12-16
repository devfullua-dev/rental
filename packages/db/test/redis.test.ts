// Модуль Redis на справжньому Redis: префікси, TTL, single-flight, точкова інвалідація, відмова Redis.
import type { StartedRedisContainer } from "@testcontainers/redis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KEY_PREFIX, cacheKey, createCacheStore, createRedis, redisReady, tagKey } from "../src/index.ts";
import { startRedis } from "./containers.ts";

let container: StartedRedisContainer;
let redis: ReturnType<typeof createRedis>;
const warnings: string[] = [];
const logger = { warn: (_o: object, msg: string) => void warnings.push(msg) };

beforeAll(async () => {
  container = await startRedis();
  redis = createRedis(container.getConnectionUrl());
  await redisReady(redis, 10_000);
}, 180_000);

afterAll(async () => {
  redis?.disconnect();
  await container?.stop();
});

describe("ключі", () => {
  it("мають префікс і не допускають довільних частин", () => {
    expect(cacheKey("catalog", "loc-1", "boats")).toBe(`${KEY_PREFIX}cache:catalog:loc-1:boats`);
    expect(() => cacheKey("catalog", "a b")).toThrow();
    expect(() => cacheKey("catalog", "user@example.com")).toThrow();
    expect(() => tagKey("bad tag")).toThrow();
  });
});

describe("кеш", () => {
  it("кожен записаний ключ має префікс і TTL", async () => {
    const store = createCacheStore(redis, logger);
    await store.remember(cacheKey("model", "m1"), 60, ["model:m1", "catalog"], async () => ({ ok: 1 }));
    const keys = await redis.keys("*");
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(key.startsWith(KEY_PREFIX)).toBe(true);
      expect(await redis.ttl(key)).toBeGreaterThan(0);
    }
  });
  it("однакові паралельні промахи об'єднуються в один запит до джерела", async () => {
    const store = createCacheStore(redis, logger);
    let calls = 0;
    const loader = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 50));
      return calls;
    };
    const values = await Promise.all(Array.from({ length: 10 }, () => store.remember(cacheKey("catalog", "sf"), 60, [], loader)));
    expect(calls).toBe(1);
    expect(new Set(values)).toEqual(new Set([1]));
  });
  it("інвалідація точкова: скидає лише ключі тегу", async () => {
    const store = createCacheStore(redis, logger);
    await store.remember(cacheKey("model", "a"), 60, ["model:a"], async () => "a");
    await store.remember(cacheKey("model", "b"), 60, ["model:b"], async () => "b");
    await store.invalidateTags(["model:a"]);
    expect(await redis.exists(cacheKey("model", "a"))).toBe(0);
    expect(await redis.exists(cacheKey("model", "b"))).toBe(1);
  });
  it("TTL має бути додатним", async () => {
    const store = createCacheStore(redis, logger);
    await expect(store.remember(cacheKey("model", "z"), 0, [], async () => 1)).rejects.toThrow();
  });
  it("недоступний Redis не ламає читання: дані беруться з джерела", async () => {
    const dead = createRedis("redis://127.0.0.1:1");
    dead.on("error", () => undefined);
    const store = createCacheStore(dead, logger);
    expect(await store.remember(cacheKey("catalog", "down"), 60, ["catalog"], async () => "from-db")).toBe("from-db");
    await expect(store.invalidateTags(["catalog"])).resolves.toBeUndefined();
    expect(warnings.some((w) => w.includes("недоступний"))).toBe(true);
    dead.disconnect();
  });
});
