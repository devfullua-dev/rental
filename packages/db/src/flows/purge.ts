// Чищення даних без подальшої ролі: прострочені сесії й давно доставлені записи outbox (регресія: таблиці лише росли).
import { and, inArray, isNotNull, lt } from "drizzle-orm";
import type { Db } from "../client.ts";
import { notificationOutbox, sessions } from "../schema.ts";

/** Доставлений запис outbox тримаємо тиждень — для розслідувань за requestId. Повторну доставку все одно відсікає унікальний dedupe_key журналу. */
export const OUTBOX_RETENTION_DAYS = 7;

export const purgeStale = async (db: Db, now: Date, limit: number): Promise<{ sessions: number; outbox: number }> => {
  const expired = db.select({ tokenHash: sessions.tokenHash }).from(sessions).where(lt(sessions.expiresAt, now)).limit(limit);
  const goneSessions = await db.delete(sessions).where(inArray(sessions.tokenHash, expired)).returning({ tokenHash: sessions.tokenHash });
  const edge = new Date(now.getTime() - OUTBOX_RETENTION_DAYS * 24 * 60 * 60 * 1_000);
  const delivered = db.select({ dedupeKey: notificationOutbox.dedupeKey }).from(notificationOutbox)
    .where(and(isNotNull(notificationOutbox.deliveredAt), lt(notificationOutbox.deliveredAt, edge))).limit(limit);
  const goneOutbox = await db.delete(notificationOutbox).where(inArray(notificationOutbox.dedupeKey, delivered)).returning({ dedupeKey: notificationOutbox.dedupeKey });
  return { sessions: goneSessions.length, outbox: goneOutbox.length };
};
