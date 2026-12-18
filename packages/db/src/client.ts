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
  return { db: drizzle(pool, { schema }), pool, close: () => closePool(pool) };
};

/**
 * pool.end() повертає керування, не чекаючи закриття з'єднань (pg-pool лише викликає client.end()). Якщо одразу
 * зупинити PostgreSQL, сервер обриває їх з 57P01, і пул випускає 'error' без слухача. Чекаємо подію 'remove' —
 * вона настає після закриття сокета — для кожного з'єднання.
 */
const closePool = async (pool: pg.Pool): Promise<void> => {
  let open = pool.totalCount;
  const closed = new Promise<void>((resolve) => {
    if (open === 0) resolve();
    pool.on("remove", () => {
      open -= 1;
      if (open === 0) resolve();
    });
  });
  await pool.end();
  await closed;
};

export const MIGRATIONS_FOLDER = fileURLToPath(new URL("./sql/migrations", import.meta.url));

export const runMigrations = (db: Db): Promise<void> => migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
