// Завантаження одиниць і активних утримань для підбору одиниць доменом.
import type { Occupancy, UnitInfo } from "@rental/domain";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import type { Db, Tx } from "../client.ts";
import { unitHolds, units } from "../schema.ts";

export const holdOwner = (h: { bookingId: string | null; offerId: string | null }): string =>
  h.bookingId ?? `offer:${h.offerId}`;

export const loadUnits = async (db: Db | Tx, locationId: string, modelIds: readonly string[]): Promise<UnitInfo[]> =>
  modelIds.length === 0
    ? []
    : db
        .select({ id: units.id, modelId: units.modelId, inventoryNumber: units.inventoryNumber, inRepairSince: units.inRepairSince })
        .from(units)
        .where(and(eq(units.locationId, locationId), inArray(units.modelId, [...modelIds])));

export const loadOccupancy = async (db: Db | Tx, unitIds: readonly string[], start: Date, end: Date): Promise<Occupancy[]> => {
  if (unitIds.length === 0) return [];
  const rows = await db
    .select()
    .from(unitHolds)
    .where(and(eq(unitHolds.active, true), inArray(unitHolds.unitId, [...unitIds]), lt(unitHolds.startsAt, end), gt(unitHolds.blockedUntil, start)));
  return rows.map((h) => ({ unitId: h.unitId, bookingId: holdOwner(h), start: h.startsAt, blockedUntil: h.blockedUntil }));
};
