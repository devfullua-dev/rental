// Єдиний модуль Redis. Кожен ключ має префікс і TTL; Redis — лише кеш і транспорт черги.
// Джерело правди — PostgreSQL: після FLUSHALL нічого не губиться, задачі відновлюються з бази.
// Недоступний Redis не ламає бронювання: кеш пропускається, читання йде в базу.
import { Redis } from "ioredis";

export const KEY_PREFIX = "rental:";
/** Префікс черги BullMQ (його ключі живуть під `rental:bull:*`). */
export const BULL_PREFIX = `${KEY_PREFIX}bull`;

export const CACHE_NAMESPACES = ["catalog", "model", "availability"] as const;
export type CacheNamespace = (typeof CACHE_NAMESPACES)[number];

const SAFE_PART = /^[A-Za-z0-9._-]+$/;

/** Ключ кешу: префікс + простір + низькокардинальні частини. Персональних даних у ключі немає. */
export const cacheKey = (namespace: CacheNamespace, ...parts: string[]): string => {
  for (const p of parts) if (!SAFE_PART.test(p)) throw new Error(`cacheKey: недопустима частина «${p}»`);
  return `${KEY_PREFIX}cache:${namespace}:${parts.join(":")}`;
};

export const tagKey = (tag: string): string => {
  if (!/^[A-Za-z0-9.:_-]+$/.test(tag)) throw new Error(`tagKey: недопустимий тег «${tag}»`);
  return `${KEY_PREFIX}tag:${tag}`;
};

export interface RedisLogger {
  warn: (obj: object, msg: string) => void;
}

export interface CacheStore {
  /** Значення з кешу або з loader; однакові паралельні промахи об'єднуються (single-flight). */
  remember: <T>(key: string, ttlSeconds: number, tags: readonly string[], loader: () => Promise<T>) => Promise<T>;
  /** Точкова інвалідація: видаляє лише ключі, прив'язані до тегу. */
  invalidateTags: (tags: readonly string[]) => Promise<void>;
}

const assertTtl = (ttlSeconds: number) => {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) throw new Error(`TTL має бути додатним цілим, отримано ${ttlSeconds}`);
};

export const createRedis = (url: string): Redis =>
  new Redis(url, {
    // Без офлайн-черги і з одним повтором: недоступний Redis дає швидку помилку, а не зависання.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    lazyConnect: false,
  });

/** Підключення для BullMQ: вимагає maxRetriesPerRequest = null. */
export type BullConnection = Redis;

export const createBullConnection = (url: string): BullConnection => new Redis(url, { maxRetriesPerRequest: null });

export const createCacheStore = (redis: Redis, logger: RedisLogger): CacheStore => {
  const inflight = new Map<string, Promise<unknown>>();

  const read = async (key: string): Promise<string | null> => {
    try {
      return await redis.get(key);
    } catch (err) {
      logger.warn({ err, key }, "redis недоступний: кеш пропущено");
      return null;
    }
  };

  const write = async (key: string, value: string, ttlSeconds: number, tags: readonly string[]) => {
    try {
      const multi = redis.multi().set(key, value, "EX", ttlSeconds);
      // Тег живе не менше за найдовший ключ, тож інвалідація завжди знаходить ключ.
      for (const tag of tags) multi.sadd(tagKey(tag), key).expire(tagKey(tag), ttlSeconds, "GT").expire(tagKey(tag), ttlSeconds, "NX");
      await multi.exec();
    } catch (err) {
      logger.warn({ err, key }, "redis недоступний: значення не закешовано");
    }
  };

  return {
    remember: async <T>(key: string, ttlSeconds: number, tags: readonly string[], loader: () => Promise<T>): Promise<T> => {
      assertTtl(ttlSeconds);
      const cached = await read(key);
      if (cached !== null) return JSON.parse(cached) as T;
      const pending = inflight.get(key);
      if (pending) return pending as Promise<T>;
      const promise = (async () => {
        try {
          const value = await loader();
          await write(key, JSON.stringify(value), ttlSeconds, tags);
          return value;
        } finally {
          inflight.delete(key);
        }
      })();
      inflight.set(key, promise);
      return promise;
    },
    invalidateTags: async (tags) => {
      try {
        for (const tag of tags) {
          const keys = await redis.smembers(tagKey(tag));
          await redis.del(tagKey(tag), ...keys);
        }
      } catch (err) {
        // Кеш короткоживучий (TTL), тож пропущена інвалідація самоусувається.
        logger.warn({ err, tags }, "redis недоступний: інвалідація пропущена");
      }
    },
  };
};

/** Чекає з'єднання (офлайн-черга вимкнена, тож до `ready` команди відхиляються). */
export const redisReady = (redis: Redis, timeoutMs: number): Promise<void> =>
  redis.status === "ready"
    ? Promise.resolve()
    : new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("redis: не дочекались з'єднання")), timeoutMs);
        redis.once("ready", () => {
          clearTimeout(timer);
          resolve();
        });
      });
