// Сирий SQL: найдешевша перевірка доступності бази для /health — Drizzle-конструктора для `SELECT 1` немає.
import { sql } from "drizzle-orm";
import type { Db } from "../client.ts";

export const pingDb = async (db: Db): Promise<void> => {
  await db.execute(sql`select 1`);
};
