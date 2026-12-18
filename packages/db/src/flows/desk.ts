// Потоки співробітника пункту: видача, прийом (зі штрафом за пізнє повернення), штраф, ремонт.
import type { Booking, FineRequest, RepairResponse, ReturnResponse } from "@rental/contracts";
import { blockedUntil, canIssueAt, conflictsAfterLateReturn, lateFee, settleDeposit } from "@rental/domain";
import { and, eq, gt } from "drizzle-orm";
import type { Tx } from "../client.ts";
import { bookings, penalties, tariffs, unitHolds, units } from "../schema.ts";
import { loadBooking, loadBookingRow } from "./booking-dto.ts";
import { type Effects, type FlowContext, FlowError, apiCatalogTags, availabilityTags, noEffects, withConflictRetry } from "./context.ts";
import { recordOutbox } from "./notifications.ts";
import { holdOwner, loadUnits } from "./occupancy.ts";
import { rehomeHolds } from "./rehome.ts";

export interface Staff {
  id: string;
  locationId: string;
}

const maintenanceOf = async (tx: Tx, modelId: string, locationId: string): Promise<number> => {
  const [t] = await tx.select({ m: tariffs.maintenanceMinutes }).from(tariffs).where(and(eq(tariffs.modelId, modelId), eq(tariffs.locationId, locationId)));
  if (!t) throw new FlowError("not-found");
  return t.m;
};

const staffBooking = async (tx: Tx, staff: Staff, bookingId: string) => {
  const row = await loadBookingRow(tx, bookingId, true);
  if (row.locationId !== staff.locationId) throw new FlowError("forbidden");
  return row;
};

export const issueBooking = async (ctx: FlowContext, staff: Staff, bookingId: string): Promise<{ booking: Booking; effects: Effects }> =>
  ctx.db.transaction(async (tx) => {
    const row = await staffBooking(tx, staff, bookingId);
    if (row.status === "issued") return { booking: await loadBooking(tx, bookingId), effects: noEffects() };
    if (row.status !== "confirmed" || row.atRisk) throw new FlowError("invalid-transition");
    // Регресія: видача броні на наступний місяць проходила, а її прийом до початку ламав утримання (500).
    if (!canIssueAt(row.startsAt, ctx.now)) throw new FlowError("issue-too-early");
    await tx.update(bookings).set({ status: "issued", issuedAt: ctx.now, version: row.version + 1 }).where(eq(bookings.id, bookingId));
    const effects = noEffects();
    effects.notifications.push({
      dedupeKey: `booking-issued:${bookingId}`, userId: row.userId, kind: "booking-issued", bookingId, offerId: null,
      money: { amountMinor: row.quote.depositMinor, currency: row.quote.currency },
    });
    // Перевірка запізнення — одразу після кінця (handleOverdue діє лише коли кінець уже минув).
    effects.jobs.push({ name: "booking.handle-overdue", key: bookingId, data: { bookingId }, runAt: new Date(row.endsAt.getTime() + 1_000) });
    await recordOutbox(tx, ctx, effects);
    return { booking: await loadBooking(tx, bookingId), effects };
  });

/**
 * Прийом. Пізнє повернення: штраф за почату годину з лімітом за добу; якщо продовження зайнятості
 * одиниці зачіпає наступну бронь — та переходить на іншу одиницю або стає «під загрозою».
 */
export const receiveBooking = async (ctx: FlowContext, staff: Staff, bookingId: string): Promise<ReturnResponse & { effects: Effects }> =>
  withConflictRetry(3, () =>
    ctx.db.transaction(async (tx) => {
      const row = await staffBooking(tx, staff, bookingId);
      const effects = noEffects();
      if (row.status === "returned") {
        const booking = await loadBooking(tx, bookingId);
        return { booking, settlement: booking.deposit!, effects };
      }
      if (row.status !== "issued") throw new FlowError("invalid-transition");

      const fee = lateFee(row.quote, row.endsAt, ctx.now);
      if (fee.amountMinor > 0) {
        // Ключ ідемпотентності штрафу за пізнє повернення — id броні: він один на бронь.
        await tx.insert(penalties).values({ id: ctx.newId(), bookingId, kind: "late-return", amountMinor: fee.amountMinor, idempotencyKey: bookingId, createdAt: ctx.now }).onConflictDoNothing();
      }

      const holds = await tx.select().from(unitHolds).where(and(eq(unitHolds.bookingId, bookingId), eq(unitHolds.active, true)));
      for (const hold of holds) {
        // Час обслуговування — з тарифу: межа утримання могла вже зсунутись через прострочення.
        const maintenanceMinutes = await maintenanceOf(tx, hold.modelId, hold.locationId);
        const until = blockedUntil(ctx.now, maintenanceMinutes);
        if (until.getTime() > hold.blockedUntil.getTime()) {
          const unitHoldsRows = await tx.select().from(unitHolds).where(and(eq(unitHolds.unitId, hold.unitId), eq(unitHolds.active, true), gt(unitHolds.blockedUntil, hold.startsAt)));
          const conflicts = conflictsAfterLateReturn({
            unitId: hold.unitId, lateBookingId: bookingId, lateBookingStart: hold.startsAt, busyUntil: until,
            occupancy: unitHoldsRows.map((h) => ({ unitId: h.unitId, bookingId: holdOwner(h), start: h.startsAt, blockedUntil: h.blockedUntil })),
          });
          const ids = new Set(conflicts.map((c) => c.bookingId));
          await rehomeHolds(tx, unitHoldsRows.filter((h) => ids.has(holdOwner(h))), [hold.unitId], effects, ctx.now);
        }
        // Повернули ще до початку броні з обслуговуванням: одиниця вільна, утримання знімається
        // (інакше [початок, межа) порожній і порушує unit_holds_period_chk — регресія, 500 при прийомі).
        await tx.update(unitHolds)
          .set(until.getTime() > hold.startsAt.getTime() ? { blockedUntil: until } : { active: false })
          .where(eq(unitHolds.id, hold.id));
      }

      const pens = await tx.select({ amountMinor: penalties.amountMinor }).from(penalties).where(eq(penalties.bookingId, bookingId));
      const settlement = settleDeposit(row.quote, pens.map((p) => p.amountMinor));
      await tx
        .update(bookings)
        .set({ status: "returned", returnedAt: ctx.now, depositRefundMinor: settlement.refundMinor, depositOutstandingMinor: settlement.outstandingMinor, version: row.version + 1 })
        .where(eq(bookings.id, bookingId));

      const modelIds = [...new Set(holds.map((h) => h.modelId))];
      effects.released.push(...modelIds.map((modelId) => ({ locationId: row.locationId, modelId })));
      effects.invalidate.push(...availabilityTags(row.locationId, modelIds));
      effects.notifications.push({
        dedupeKey: `booking-returned:${bookingId}`, userId: row.userId, kind: "booking-returned", bookingId, offerId: null,
        money: { amountMinor: settlement.refundMinor, currency: settlement.currency },
      });
      await recordOutbox(tx, ctx, effects);
      return { booking: await loadBooking(tx, bookingId), settlement, effects };
    }),
  );

export const fineBooking = async (ctx: FlowContext, staff: Staff, req: FineRequest): Promise<{ booking: Booking; effects: Effects }> =>
  ctx.db.transaction(async (tx) => {
    const row = await staffBooking(tx, staff, req.bookingId);
    if (row.status !== "issued" && row.status !== "returned") throw new FlowError("invalid-transition");
    const [existing] = await tx.select().from(penalties).where(and(eq(penalties.bookingId, req.bookingId), eq(penalties.idempotencyKey, req.idempotencyKey)));
    if (existing && (existing.kind !== req.kind || existing.amountMinor !== req.amountMinor)) throw new FlowError("idempotency-conflict");
    if (!existing) {
      await tx.insert(penalties).values({ id: ctx.newId(), bookingId: req.bookingId, kind: req.kind, amountMinor: req.amountMinor, idempotencyKey: req.idempotencyKey, createdAt: ctx.now }).onConflictDoNothing();
    }
    if (row.status === "returned") {
      const pens = await tx.select({ amountMinor: penalties.amountMinor }).from(penalties).where(eq(penalties.bookingId, req.bookingId));
      const s = settleDeposit(row.quote, pens.map((p) => p.amountMinor));
      await tx.update(bookings).set({ depositRefundMinor: s.refundMinor, depositOutstandingMinor: s.outstandingMinor }).where(eq(bookings.id, req.bookingId));
    }
    return { booking: await loadBooking(tx, req.bookingId), effects: noEffects() };
  });

/** Ремонт: одиниця недоступна з цього моменту; майбутні броні на ній переназначаються. */
export const sendToRepair = async (ctx: FlowContext, staff: Staff, unitId: string): Promise<RepairResponse & { effects: Effects }> =>
  withConflictRetry(3, () =>
    ctx.db.transaction(async (tx) => {
      // Права — до будь-якого блокування: чужий пункт не тримає рядків цього пункту.
      const [found] = await tx.select({ locationId: units.locationId, modelId: units.modelId }).from(units).where(eq(units.id, unitId));
      if (!found) throw new FlowError("not-found");
      if (found.locationId !== staff.locationId) throw new FlowError("forbidden");
      // Усі одиниці моделі — FOR UPDATE у порядку id, як і нова бронь (регресія: ремонт брав свою одиницю першою,
      // а решту — у порядку id; бронь у зворотному порядку давала взаємоблокування 40P01 і витрачала спроби).
      await loadUnits(tx, found.locationId, [found.modelId], { lock: "update" });
      const [unit] = await tx.select().from(units).where(eq(units.id, unitId));
      if (!unit) throw new FlowError("not-found");
      if (unit.inRepairSince) throw new FlowError("unit-in-repair");
      await tx.update(units).set({ inRepairSince: ctx.now }).where(eq(units.id, unitId));

      const holds = await tx.select().from(unitHolds).where(and(eq(unitHolds.unitId, unitId), eq(unitHolds.active, true), gt(unitHolds.blockedUntil, ctx.now)));
      // Послідовно: одна транзакція — одне з'єднання, паралельні запити в ньому недопустимі.
      const statuses: (string | null)[] = [];
      for (const h of holds) statuses.push(h.bookingId ? (await loadBookingRow(tx, h.bookingId)).status : null);
      // Видана одиниця фізично в клієнта — її бронь не переносимо. Пропозиції листа очікування переносяться.
      const movable = holds.filter((h, i) => h.offerId !== null || statuses[i] === "created" || statuses[i] === "confirmed");
      const effects = noEffects();
      const result = await rehomeHolds(tx, movable, [unitId], effects, ctx.now);
      effects.invalidate.push(...availabilityTags(unit.locationId, [unit.modelId]), ...apiCatalogTags(unit.modelId));
      await recordOutbox(tx, ctx, effects);
      return { unitId, modelId: unit.modelId, locationId: unit.locationId, inRepairSince: ctx.now.toISOString(), reassigned: result.reassigned, atRisk: result.atRisk, effects };
    }),
  );

/**
 * Пізнє повернення, що ще триває: одиниця зайнята щонайменше до «зараз + обслуговування».
 * Якщо це зачіпає наступну бронь цієї одиниці — система одразу підміняє одиницю
 * або ставить бронь «під загрозою». Повтор безпечний: рухається лише межа зайнятості.
 */
export const handleOverdue = async (ctx: FlowContext, bookingId: string): Promise<Effects> =>
  withConflictRetry(3, () =>
    ctx.db.transaction(async (tx) => {
      const row = await loadBookingRow(tx, bookingId, true);
      const effects = noEffects();
      if (row.status !== "issued" || row.endsAt.getTime() >= ctx.now.getTime()) return effects;
      const holds = await tx.select().from(unitHolds).where(and(eq(unitHolds.bookingId, bookingId), eq(unitHolds.active, true)));
      for (const hold of holds) {
        // Час обслуговування — з тарифу: межа утримання могла вже зсунутись через прострочення.
        const maintenanceMinutes = await maintenanceOf(tx, hold.modelId, hold.locationId);
        const until = blockedUntil(ctx.now, maintenanceMinutes);
        if (until.getTime() <= hold.blockedUntil.getTime()) continue;
        const rows = await tx.select().from(unitHolds).where(and(eq(unitHolds.unitId, hold.unitId), eq(unitHolds.active, true), gt(unitHolds.blockedUntil, hold.startsAt)));
        const conflicts = conflictsAfterLateReturn({
          unitId: hold.unitId, lateBookingId: bookingId, lateBookingStart: hold.startsAt, busyUntil: until,
          occupancy: rows.map((h) => ({ unitId: h.unitId, bookingId: holdOwner(h), start: h.startsAt, blockedUntil: h.blockedUntil })),
        });
        const ids = new Set(conflicts.map((c) => c.bookingId));
        await rehomeHolds(tx, rows.filter((h) => ids.has(holdOwner(h))), [hold.unitId], effects, ctx.now);
        await tx.update(unitHolds).set({ blockedUntil: until }).where(eq(unitHolds.id, hold.id));
      }
      await recordOutbox(tx, ctx, effects);
      return effects;
    }),
  );
