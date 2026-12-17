// Читання для пункту: видачі й повернення на сьогодні, розклад одиниць по днях.
import type { DeskTodayResponse, ScheduleResponse } from "@rental/contracts";
import { addLocalDaysToDate, localDateOf, startOfLocalDate, toLocalDateTime } from "@rental/domain";
import { and, asc, eq, gt, gte, inArray, lt, or } from "drizzle-orm";
import type { Db } from "../client.ts";
import { toBookingDtos } from "../flows/booking-dto.ts";
import { loadLocation } from "../flows/targets.ts";
import { bookings, models, unitHolds, units } from "../schema.ts";

export const loadDeskToday = async (db: Db, locationId: string, now: Date): Promise<DeskTodayResponse> => {
  const location = await loadLocation(db, locationId);
  const date = localDateOf(now, location.timeZone);
  const dayEnd = startOfLocalDate(addLocalDaysToDate(date, 1, location.timeZone), location.timeZone);
  // Видачі: підтверджені з початком до кінця сьогодні (включно з тими, хто запізнюється, але ще не «не прийшов»).
  const issues = await db.select().from(bookings).where(and(eq(bookings.locationId, locationId), eq(bookings.status, "confirmed"), lt(bookings.startsAt, dayEnd))).orderBy(asc(bookings.startsAt));
  // Повернення: видані з кінцем до кінця сьогодні, включно з простроченими.
  const returns = await db.select().from(bookings).where(and(eq(bookings.locationId, locationId), eq(bookings.status, "issued"), lt(bookings.endsAt, dayEnd))).orderBy(asc(bookings.endsAt));
  const dayStart = startOfLocalDate(date, location.timeZone);
  const fineable = await db.select().from(bookings).where(and(
    eq(bookings.locationId, locationId),
    or(eq(bookings.status, "issued"), and(eq(bookings.status, "returned"), gte(bookings.returnedAt, dayStart))),
  )).orderBy(asc(bookings.endsAt), asc(bookings.id));
  return {
    date, timeZone: location.timeZone, issues: await toBookingDtos(db, issues), returns: await toBookingDtos(db, returns),
    fineable: await toBookingDtos(db, fineable),
  };
};

export const loadSchedule = async (db: Db, locationId: string, from: string, days: number): Promise<ScheduleResponse> => {
  const location = await loadLocation(db, locationId);
  const start = startOfLocalDate(from, location.timeZone);
  const end = startOfLocalDate(addLocalDaysToDate(from, days, location.timeZone), location.timeZone);
  const unitRows = await db
    .select({ unit: units, modelName: models.name })
    .from(units)
    .innerJoin(models, eq(models.id, units.modelId))
    .where(eq(units.locationId, locationId))
    .orderBy(asc(units.inventoryNumber));
  const holds = unitRows.length
    ? await db
        .select({ hold: unitHolds, status: bookings.status, endsAt: bookings.endsAt })
        .from(unitHolds)
        .innerJoin(bookings, eq(bookings.id, unitHolds.bookingId))
        .where(and(eq(unitHolds.active, true), inArray(unitHolds.unitId, unitRows.map((u) => u.unit.id)), lt(unitHolds.startsAt, end), gt(unitHolds.blockedUntil, start)))
        .orderBy(asc(unitHolds.startsAt))
    : [];
  return {
    from, days, timeZone: location.timeZone,
    units: unitRows.map(({ unit, modelName }) => ({
      unitId: unit.id, inventoryNumber: unit.inventoryNumber, modelId: unit.modelId, modelName,
      inRepairSince: unit.inRepairSince?.toISOString() ?? null,
      slots: holds.filter((h) => h.hold.unitId === unit.id).map((h) => ({
        bookingId: h.hold.bookingId!, startsAt: h.hold.startsAt.toISOString(), endsAt: h.endsAt.toISOString(),
        blockedUntil: h.hold.blockedUntil.toISOString(), status: h.status,
        localStartsAt: toLocalDateTime(h.hold.startsAt, location.timeZone), localBlockedUntil: toLocalDateTime(h.hold.blockedUntil, location.timeZone),
      })),
    })),
  };
};
