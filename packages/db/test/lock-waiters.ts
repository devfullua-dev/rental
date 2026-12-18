// Тестовий хелпер (сирий SQL): скільки з'єднань бази зараз чекають на блокування рядка. Drizzle не описує системні
// представлення PostgreSQL. Потрібно тестам гонок: вони чекають на подію «транзакція заблокувалась», а не на таймаут.
import { sql } from "drizzle-orm";
import type { Db } from "../src/index.ts";

export const countLockWaiters = async (db: Db): Promise<number> => {
  // eslint-disable-next-line no-restricted-syntax -- тестовий хелпер: системне представлення PostgreSQL, Drizzle його не описує.
  const rows = await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock'`);
  const row = rows.rows[0];
  if (!row) throw new Error("countLockWaiters: порожня відповідь");
  return row.n;
};

/** Скільки взаємоблокувань PostgreSQL виявив у цій базі (лічильник pg_stat_database). */
export const countDeadlocks = async (db: Db): Promise<number> => {
  // eslint-disable-next-line no-restricted-syntax -- тестовий хелпер: системне представлення PostgreSQL, Drizzle його не описує.
  const rows = await db.execute<{ n: number }>(sql`select deadlocks::int as n from pg_stat_database where datname = current_database()`);
  const row = rows.rows[0];
  if (!row) throw new Error("countDeadlocks: порожня відповідь");
  return row.n;
};
