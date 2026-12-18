// Перенесення утримань броней на іншу одиницю тієї самої моделі (ремонт, пізнє повернення).
// Без вільної одиниці бронь стає «під загрозою», а її утримання знімається, щоб не блокувати факт.
// Утримання пропозицій листа очікування теж переносяться; якщо нікуди — пропозиція закривається,
// а запис повертається в чергу (регресія: утримання пропозиції блокувало прийом і лишалось на одиниці в ремонті).
import { reassign } from "@rental/domain";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import type { Tx } from "../client.ts";
import { bookings, unitHolds, waitlistEntries, waitlistOffers } from "../schema.ts";
import { type Effects, availabilityTags } from "./context.ts";
import { loadUnits } from "./occupancy.ts";

type HoldRow = typeof unitHolds.$inferSelect;

export interface RehomeResult {
  reassigned: { bookingId: string; fromUnitId: string; toUnitId: string }[];
  atRisk: string[];
}

export const rehomeHolds = async (
  tx: Tx,
  holds: readonly HoldRow[],
  excludeUnitIds: readonly string[],
  effects: Effects,
  now: Date,
): Promise<RehomeResult> => {
  const movingHolds = holds.filter((h) => h.bookingId !== null || h.offerId !== null);
  if (movingHolds.length === 0) return { reassigned: [], atRisk: [] };
  const locationId = movingHolds[0]!.locationId;
  const modelIds = [...new Set(movingHolds.map((h) => h.modelId))];
  const unitList = await loadUnits(tx, locationId, modelIds, { lock: true });
  const from = new Date(Math.min(...movingHolds.map((h) => h.startsAt.getTime())));
  const to = new Date(Math.max(...movingHolds.map((h) => h.blockedUntil.getTime())));
  // Ідентичність — утримання, а не бронь: комплект тримає кілька одиниць однієї моделі,
  // і кожне його утримання має лишатись на своїй одиниці (регресія: перенос на «сусідню» одиницю тієї ж броні).
  const others = unitList.length === 0 ? [] : await tx.select().from(unitHolds).where(and(
    eq(unitHolds.active, true), inArray(unitHolds.unitId, unitList.map((u) => u.id)), lt(unitHolds.startsAt, to), gt(unitHolds.blockedUntil, from),
  ));
  const occupancy = others.map((h) => ({ unitId: h.unitId, ownerKey: h.id, start: h.startsAt, blockedUntil: h.blockedUntil }));

  const byHold = reassign({
    affected: movingHolds.map((h) => ({ ownerKey: h.id, modelId: h.modelId, unitId: h.unitId, start: h.startsAt, blockedUntil: h.blockedUntil })),
    units: unitList,
    occupancy,
    excludeUnitIds,
  });
  const holdById = new Map(movingHolds.map((h) => [h.id, h]));
  const isBooking = (holdId: string) => holdById.get(holdId)!.bookingId !== null;
  const result: RehomeResult = {
    reassigned: byHold.reassigned.filter((r) => isBooking(r.ownerKey)).map(({ ownerKey, ...r }) => ({ ...r, bookingId: holdById.get(ownerKey)!.bookingId! })),
    atRisk: [...new Set(byHold.atRisk.filter(isBooking).map((id) => holdById.get(id)!.bookingId!))],
  };

  const bookingIds = movingHolds.flatMap((h) => (h.bookingId ? [h.bookingId] : []));
  const owners = bookingIds.length === 0 ? [] : await tx.select({ id: bookings.id, userId: bookings.userId }).from(bookings).where(inArray(bookings.id, bookingIds));
  const userOf = new Map(owners.map((o) => [o.id, o.userId]));

  for (const r of byHold.reassigned) {
    const hold = holdById.get(r.ownerKey)!;
    // Exclusion constraint перевірить і цей перенос у момент фіксації.
    await tx.update(unitHolds).set({ unitId: r.toUnitId }).where(eq(unitHolds.id, hold.id));
    // Пропозиція просто переїжджає на іншу одиницю: клієнт ще не має броні, повідомляти нема про що.
    if (hold.bookingId === null) continue;
    const bookingId = hold.bookingId;
    effects.notifications.push({
      // Ключ — конкретний перенос (звідки, куди, коли): утримання може повернутись на ту саму одиницю пізніше,
      // і це нове сповіщення (регресія: ключ «утримання:одиниця» повторювався, друге сповіщення губилось).
      // Повтор тієї самої транзакції відкочує й outbox, тож час у ключі дублів не створює.
      dedupeKey: `booking-reassigned:${hold.id}:${hold.unitId}>${r.toUnitId}:${now.toISOString()}`, userId: userOf.get(bookingId)!, kind: "booking-reassigned",
      bookingId, offerId: null, money: null,
    });
  }
  for (const holdId of byHold.atRisk.filter(isBooking)) await tx.update(unitHolds).set({ active: false }).where(eq(unitHolds.id, holdId));
  const lostOffers = [...new Set(byHold.atRisk.filter((id) => !isBooking(id)).map((id) => holdById.get(id)!.offerId!))];
  for (const offerId of lostOffers) await withdrawOffer(tx, offerId, effects);
  for (const bookingId of result.atRisk) {
    await tx.update(bookings).set({ atRisk: true }).where(eq(bookings.id, bookingId));
    effects.notifications.push({
      // Ключ — подія, а не бронь: після restoreAtRisk бронь може знову потрапити «під загрозу», і це нове сповіщення.
      dedupeKey: `booking-at-risk:${bookingId}:${now.toISOString()}`, userId: userOf.get(bookingId)!, kind: "booking-at-risk", bookingId, offerId: null, money: null,
    });
  }
  effects.invalidate.push(...availabilityTags(locationId, modelIds));
  // Розклад одиниць змінився: місце могло звільнитись для броні «під загрозою» чи листа очікування (ADR 0003).
  effects.released.push(...modelIds.map((modelId) => ({ locationId, modelId })));
  return result;
};

/**
 * Пропозицію більше нічим забезпечити: утримання знімаються, пропозиція закривається як «спливла»,
 * запис знову чекає в черзі (воркер запропонує місце, щойно воно з'явиться).
 */
const withdrawOffer = async (tx: Tx, offerId: string, effects: Effects) => {
  const closed = await tx.update(waitlistOffers).set({ status: "expired" }).where(and(eq(waitlistOffers.id, offerId), eq(waitlistOffers.status, "pending"))).returning();
  await tx.update(unitHolds).set({ active: false }).where(and(eq(unitHolds.offerId, offerId), eq(unitHolds.active, true)));
  const offer = closed[0];
  if (!offer) return;
  const [entry] = await tx.update(waitlistEntries).set({ status: "waiting" }).where(and(eq(waitlistEntries.id, offer.entryId), eq(waitlistEntries.status, "offered"))).returning();
  if (!entry) return;
  effects.notifications.push({
    dedupeKey: `waitlist-offer-expired:${offerId}`, userId: entry.userId, kind: "waitlist-offer-expired", bookingId: null, offerId, money: null,
  });
};
