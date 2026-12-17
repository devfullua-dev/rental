// Що вже мало статися на цей момент — джерело правди для відновлення воркером (після простою чи FLUSHALL).
import { CONFIRM_WINDOW_MINUTES, NO_SHOW_AFTER_MINUTES } from "@rental/domain";
import { and, asc, eq, gt, inArray, lt, lte } from "drizzle-orm";
import type { Db } from "../client.ts";
import { bookings, kitParts, waitlistEntries, waitlistOffers } from "../schema.ts";

const MINUTE = 60_000;

export interface DueBooking {
  id: string;
  requestId: string;
}

/** Непідтверджені броні, дедлайн яких минув. */
export const dueAutoCancel = (db: Db, now: Date, limit: number): Promise<DueBooking[]> =>
  db.select({ id: bookings.id, requestId: bookings.requestId }).from(bookings)
    .where(and(eq(bookings.status, "created"), lte(bookings.confirmBy, now)))
    .orderBy(asc(bookings.confirmBy)).limit(limit);

/** Підтверджені броні, клієнт яких не прийшов протягом 3 годин після початку. */
export const dueNoShow = (db: Db, now: Date, limit: number): Promise<DueBooking[]> =>
  db.select({ id: bookings.id, requestId: bookings.requestId }).from(bookings)
    .where(and(eq(bookings.status, "confirmed"), lte(bookings.startsAt, new Date(now.getTime() - NO_SHOW_AFTER_MINUTES * MINUTE))))
    .orderBy(asc(bookings.startsAt)).limit(limit);

/** Видані броні, кінець яких минув (пізнє повернення ще триває). */
export const overdueIssued = (db: Db, now: Date, limit: number): Promise<DueBooking[]> =>
  db.select({ id: bookings.id, requestId: bookings.requestId }).from(bookings)
    .where(and(eq(bookings.status, "issued"), lt(bookings.endsAt, now)))
    .orderBy(asc(bookings.endsAt)).limit(limit);

/** Пропозиції листа очікування, що спливли. */
export const dueOfferExpiry = (db: Db, now: Date, limit: number): Promise<DueBooking[]> =>
  db.select({ id: waitlistOffers.id, requestId: waitlistOffers.requestId }).from(waitlistOffers)
    .where(and(eq(waitlistOffers.status, "pending"), lte(waitlistOffers.expiresAt, now)))
    .orderBy(asc(waitlistOffers.expiresAt)).limit(limit);

/** Моделі (у пунктах), на які хтось чекає в черзі — щоб не загубити пропозицію після FLUSHALL. */
export const waitedModels = async (db: Db, now: Date): Promise<{ locationId: string; modelId: string }[]> => {
  const entries = await db.select({ locationId: waitlistEntries.locationId, modelId: waitlistEntries.modelId, kitId: waitlistEntries.kitId })
    .from(waitlistEntries).where(and(eq(waitlistEntries.status, "waiting"), gt(waitlistEntries.startsAt, now)));
  const kitIds = [...new Set(entries.flatMap((e) => (e.kitId ? [e.kitId] : [])))];
  const parts = kitIds.length ? await db.select().from(kitParts).where(inArray(kitParts.kitId, kitIds)) : [];
  const pairs = new Map<string, { locationId: string; modelId: string }>();
  for (const e of entries) {
    const modelIds = e.modelId ? [e.modelId] : parts.filter((p) => p.kitId === e.kitId).map((p) => p.modelId);
    for (const modelId of modelIds) pairs.set(`${e.locationId}:${modelId}`, { locationId: e.locationId, modelId });
  }
  return [...pairs.values()];
};

/** Для довідки в логах: вікно підтвердження, хв. */
export const DUE_WINDOWS = { confirmMinutes: CONFIRM_WINDOW_MINUTES, noShowMinutes: NO_SHOW_AFTER_MINUTES } as const;
