// Завантаження одиниць і активних утримань для підбору одиниць доменом.
import type { Occupancy, UnitInfo } from "@rental/domain";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import type { Db, Tx } from "../client.ts";
import { unitHolds, units } from "../schema.ts";

export const holdOwner = (h: { bookingId: string | null; offerId: string | null }): string =>
  h.bookingId ?? `offer:${h.offerId}`;

/**
 * Одиниці моделей у пункті. У потоці, що займає одиницю, — з `lock: true` (FOR SHARE у порядку id):
 * відправка в ремонт блокує рядок одиниці FOR UPDATE, тож бронь чи пропозиція або бачить уже зафіксований
 * ремонт, або ремонт чекає її коміту й переносить її утримання (регресія: паралельна бронь сідала на одиницю в ремонті).
 * Нова бронь бере `lock: "update"`: броні однієї моделі в пункті підбирають одиниці по черзі й бачать зафіксовані
 * утримання одна одної (регресія: усі обирали ту саму першу вільну одиницю, і при кількох вільних частина
 * запитів вичерпувала повтори на 23P01 та отримувала «немає місць»). Перетини й надалі гарантує EXCLUDE.
 */
export const loadUnits = async (db: Db | Tx, locationId: string, modelIds: readonly string[], opts: { lock?: boolean | "update" } = {}): Promise<UnitInfo[]> => {
  if (modelIds.length === 0) return [];
  const query = db
    .select({ id: units.id, modelId: units.modelId, inventoryNumber: units.inventoryNumber, inRepairSince: units.inRepairSince })
    .from(units)
    .where(and(eq(units.locationId, locationId), inArray(units.modelId, [...modelIds])))
    .orderBy(asc(units.id));
  if (opts.lock === "update") return query.for("update");
  return opts.lock ? query.for("share") : query;
};

export const loadOccupancy = async (db: Db | Tx, unitIds: readonly string[], start: Date, end: Date): Promise<Occupancy[]> => {
  if (unitIds.length === 0) return [];
  const rows = await db
    .select()
    .from(unitHolds)
    .where(and(eq(unitHolds.active, true), inArray(unitHolds.unitId, [...unitIds]), lt(unitHolds.startsAt, end), gt(unitHolds.blockedUntil, start)));
  return rows.map((h) => ({ unitId: h.unitId, bookingId: holdOwner(h), start: h.startsAt, blockedUntil: h.blockedUntil }));
};
