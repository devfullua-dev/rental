// Справжні PostgreSQL і Redis через Testcontainers. Кожен файл тестів — власні контейнери (ізоляція).
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { RedisContainer, type StartedRedisContainer } from "@testcontainers/redis";
import { type DbHandle, createDb, runMigrations } from "../src/index.ts";

export const POSTGRES_IMAGE = "postgres:18-alpine";
export const REDIS_IMAGE = "redis:8-alpine";

export interface TestDb extends DbHandle {
  container: StartedPostgreSqlContainer;
  url: string;
  stop: () => Promise<void>;
}

export const startPostgres = async (): Promise<TestDb> => {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
  const url = container.getConnectionUri();
  const handle = createDb({ url, maxConnections: 60 });
  await runMigrations(handle.db);
  return {
    ...handle,
    container,
    url,
    stop: async () => {
      await handle.close();
      await container.stop();
    },
  };
};

export const startRedis = async (): Promise<StartedRedisContainer> => new RedisContainer(REDIS_IMAGE).start();
