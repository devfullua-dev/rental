// Вихід зі стану «під загрозою»: щойно звільняється одиниця потрібної моделі, бронь знову отримує утримання.
// Регресія: бронь «під загрозою» лишалась без одиниці назавжди — видача заблокована, хоч одиниця вже вільна.
import { allocate, blockedUntil } from "@rental/domain";
import { and, asc, eq, gt, inArray, or } from "drizzle-orm";
import type { Db } from "../client.ts";
import { bookings, kitParts, unitHolds } from "../schema.ts";
import { loadBookingRow } from "./booking-dto.ts";
import { type Effects, type FlowContext, availabilityTags, noEffects, withConflictRetry } from "./context.ts";
import { recordOutbox } from "./notifications.ts";
import { loadOccupancy, loadUnits } from "./occupancy.ts";
import { resolveTarget } from "./targets.ts";

/** Повторний підбір одиниць для частин броні «під загрозою». Повтор безпечний: діє лише поки прапорець стоїть. */
export const restoreAtRisk = async (ctx: FlowContext, bookingId: string): Promise<Effects> =>
  withConflictRetry(3, () =>
    ctx.db.transaction(async (tx) => {
      const row = await loadBookingRow(tx, bookingId, true);
      const effects = noEffects();
      const live = row.status === "created" || row.status === "confirmed";
      if (!row.atRisk || !live || row.startsAt.getTime() <= ctx.now.getTime()) return effects;

      const target = await resolveTarget(tx, row.locationId, row.targetKind === "model" ? { kind: "model", modelId: row.modelId! } : { kind: "kit", kitId: row.kitId! });
      const held = await tx.select().from(unitHolds).where(and(eq(unitHolds.bookingId, bookingId), eq(unitHolds.active, true)));
      const missing = target.parts
        .map((p) => ({ ...p, quantity: p.quantity - held.filter((h) => h.modelId === p.modelId).length }))
        .filter((p) => p.quantity > 0);
      const modelIds = missing.map((p) => p.modelId);
      if (missing.length > 0) {
        const unitList = await loadUnits(tx, row.locationId, modelIds, { lock: true });
        const horizon = blockedUntil(row.endsAt, Math.max(...missing.map((p) => p.maintenanceMinutes)));
        const occupancy = await loadOccupancy(tx, unitList.map((u) => u.id), row.startsAt, horizon);
        const allocation = allocate({ parts: missing, units: unitList, occupancy, start: row.startsAt, end: row.endsAt });
        if (!allocation.ok) return effects;
        const maintenance = new Map(missing.map((p) => [p.modelId, p.maintenanceMinutes]));
        for (const a of allocation.assignments) {
          const holdId = ctx.newId();
          await tx.insert(unitHolds).values({
            id: holdId, unitId: a.unitId, modelId: a.modelId, locationId: row.locationId, kind: "booking", bookingId,
            startsAt: row.startsAt, blockedUntil: blockedUntil(row.endsAt, maintenance.get(a.modelId)!), active: true,
          });
          effects.notifications.push({
            dedupeKey: `booking-reassigned:${holdId}:${a.unitId}`, userId: row.userId, kind: "booking-reassigned", bookingId, offerId: null, money: null,
          });
        }
      }
      await tx.update(bookings).set({ atRisk: false, version: row.version + 1 }).where(eq(bookings.id, bookingId));
      effects.invalidate.push(...availabilityTags(row.locationId, modelIds));
      await recordOutbox(tx, ctx, effects);
      return effects;
    }),
  );

/** Майбутні броні «під загрозою» в пункті, яким потрібна модель (сама чи в комплекті) — у порядку початку. */
export const atRiskBookingsFor = async (db: Db, locationId: string, modelId: string, now: Date): Promise<{ id: string; requestId: string }[]> => {
  const kitIds = (await db.select({ kitId: kitParts.kitId }).from(kitParts).where(eq(kitParts.modelId, modelId))).map((k) => k.kitId);
  return db.select({ id: bookings.id, requestId: bookings.requestId }).from(bookings)
    .where(and(
      eq(bookings.locationId, locationId), eq(bookings.atRisk, true), inArray(bookings.status, ["created", "confirmed"]), gt(bookings.startsAt, now),
      kitIds.length > 0 ? or(eq(bookings.modelId, modelId), inArray(bookings.kitId, kitIds)) : eq(bookings.modelId, modelId),
    ))
    .orderBy(asc(bookings.startsAt), asc(bookings.id));
};

/** Усі майбутні броні «під загрозою» — для звірки воркера. */
export const dueAtRisk = (db: Db, now: Date, limit: number): Promise<{ id: string; requestId: string }[]> =>
  db.select({ id: bookings.id, requestId: bookings.requestId }).from(bookings)
    .where(and(eq(bookings.atRisk, true), inArray(bookings.status, ["created", "confirmed"]), gt(bookings.startsAt, now)))
    .orderBy(asc(bookings.startsAt)).limit(limit);
