// Перенесення утримань броней на іншу одиницю тієї самої моделі (ремонт, пізнє повернення).
// Без вільної одиниці бронь стає «під загрозою», а її утримання знімається, щоб не блокувати факт.
import { reassign } from "@rental/domain";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import type { Tx } from "../client.ts";
import { bookings, unitHolds } from "../schema.ts";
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
): Promise<RehomeResult> => {
  const bookingHolds = holds.filter((h) => h.bookingId !== null);
  if (bookingHolds.length === 0) return { reassigned: [], atRisk: [] };
  const locationId = bookingHolds[0]!.locationId;
  const modelIds = [...new Set(bookingHolds.map((h) => h.modelId))];
  const unitList = await loadUnits(tx, locationId, modelIds);
  const from = new Date(Math.min(...bookingHolds.map((h) => h.startsAt.getTime())));
  const to = new Date(Math.max(...bookingHolds.map((h) => h.blockedUntil.getTime())));
  // Ідентичність — утримання, а не бронь: комплект тримає кілька одиниць однієї моделі,
  // і кожне його утримання має лишатись на своїй одиниці (регресія: перенос на «сусідню» одиницю тієї ж броні).
  const others = unitList.length === 0 ? [] : await tx.select().from(unitHolds).where(and(
    eq(unitHolds.active, true), inArray(unitHolds.unitId, unitList.map((u) => u.id)), lt(unitHolds.startsAt, to), gt(unitHolds.blockedUntil, from),
  ));
  const occupancy = others.map((h) => ({ unitId: h.unitId, bookingId: h.id, start: h.startsAt, blockedUntil: h.blockedUntil }));

  const byHold = reassign({
    affected: bookingHolds.map((h) => ({ bookingId: h.id, modelId: h.modelId, unitId: h.unitId, start: h.startsAt, blockedUntil: h.blockedUntil })),
    units: unitList,
    occupancy,
    excludeUnitIds,
  });
  const holdById = new Map(bookingHolds.map((h) => [h.id, h]));
  const result: RehomeResult = {
    reassigned: byHold.reassigned.map((r) => ({ ...r, bookingId: holdById.get(r.bookingId)!.bookingId! })),
    atRisk: [...new Set(byHold.atRisk.map((id) => holdById.get(id)!.bookingId!))],
  };

  const owners = await tx
    .select({ id: bookings.id, userId: bookings.userId })
    .from(bookings)
    .where(inArray(bookings.id, bookingHolds.map((h) => h.bookingId!)));
  const userOf = new Map(owners.map((o) => [o.id, o.userId]));

  for (const r of byHold.reassigned) {
    const hold = holdById.get(r.bookingId)!;
    const bookingId = hold.bookingId!;
    // Exclusion constraint перевірить і цей перенос у момент фіксації.
    await tx.update(unitHolds).set({ unitId: r.toUnitId }).where(eq(unitHolds.id, hold.id));
    effects.notifications.push({
      dedupeKey: `booking-reassigned:${hold.id}:${r.toUnitId}`, userId: userOf.get(bookingId)!, kind: "booking-reassigned",
      bookingId, offerId: null, money: null,
    });
  }
  for (const holdId of byHold.atRisk) await tx.update(unitHolds).set({ active: false }).where(eq(unitHolds.id, holdId));
  for (const bookingId of result.atRisk) {
    await tx.update(bookings).set({ atRisk: true }).where(eq(bookings.id, bookingId));
    effects.notifications.push({
      dedupeKey: `booking-at-risk:${bookingId}`, userId: userOf.get(bookingId)!, kind: "booking-at-risk", bookingId, offerId: null, money: null,
    });
  }
  effects.invalidate.push(...availabilityTags(locationId, modelIds));
  return result;
};
