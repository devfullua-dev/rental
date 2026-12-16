// Підключення до PostgreSQL. Рядок підключення приходить з конфігурації застосунку.
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import pg from "pg";
import * as schema from "./schema.ts";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface DbHandle {
  db: Db;
  pool: pg.Pool;
  close: () => Promise<void>;
}

export const createDb = (options: { url: string; maxConnections: number }): DbHandle => {
  const pool = new pg.Pool({ connectionString: options.url, max: options.maxConnections });
  return { db: drizzle(pool, { schema }), pool, close: () => pool.end() };
};

export const MIGRATIONS_FOLDER = fileURLToPath(new URL("./sql/migrations", import.meta.url));

export const runMigrations = (db: Db): Promise<void> => migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
