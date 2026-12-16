// Переназначення броней на іншу одиницю тієї самої моделі:
// після відправлення в ремонт або коли пізнє повернення зачіпає наступну бронь.
import { type Occupancy, type UnitInfo, freeUnitsOf } from "./availability.ts";

export interface AffectedBooking {
  bookingId: string;
  modelId: string;
  unitId: string;
  start: Date;
  blockedUntil: Date;
}

export interface ReassignmentResult {
  reassigned: { bookingId: string; fromUnitId: string; toUnitId: string }[];
  /** Переназначити не вдалося — бронь «під загрозою». */
  atRisk: string[];
}

export const reassign = (input: {
  affected: readonly AffectedBooking[];
  units: readonly UnitInfo[];
  occupancy: readonly Occupancy[];
  /** Одиниці, на які переназначати не можна (та, що в ремонті чи не повернута). */
  excludeUnitIds: readonly string[];
}): ReassignmentResult => {
  const moving = new Set(input.affected.map((a) => a.bookingId));
  // Зайнятість без броней, що переносяться: їх місце звільняється і займається заново.
  let occupancy = input.occupancy.filter((o) => !moving.has(o.bookingId));
  const candidates = input.units.filter((u) => !input.excludeUnitIds.includes(u.id));
  const result: ReassignmentResult = { reassigned: [], atRisk: [] };

  const ordered = [...input.affected].sort((a, b) => a.start.getTime() - b.start.getTime() || a.bookingId.localeCompare(b.bookingId));
  for (const booking of ordered) {
    const window = { start: booking.start, end: booking.blockedUntil };
    const [unit] = freeUnitsOf(booking.modelId, candidates, window, occupancy);
    if (!unit) {
      result.atRisk.push(booking.bookingId);
      continue;
    }
    occupancy = [...occupancy, { unitId: unit.id, bookingId: booking.bookingId, start: booking.start, blockedUntil: booking.blockedUntil }];
    result.reassigned.push({ bookingId: booking.bookingId, fromUnitId: booking.unitId, toUnitId: unit.id });
  }
  return result;
};

/**
 * Пізнє повернення: одиниця зайнята щонайменше до `busyUntil` (зараз + обслуговування).
 * Повертає наступні броні цієї одиниці, які починаються раніше — їх треба переназначити.
 */
export const conflictsAfterLateReturn = (input: {
  unitId: string;
  lateBookingId: string;
  lateBookingStart: Date;
  busyUntil: Date;
  occupancy: readonly Occupancy[];
}): Occupancy[] =>
  input.occupancy
    .filter(
      (o) =>
        o.unitId === input.unitId && o.bookingId !== input.lateBookingId &&
        o.start.getTime() >= input.lateBookingStart.getTime() &&
        o.start.getTime() < input.busyUntil.getTime(),
    )
    .sort((a, b) => a.start.getTime() - b.start.getTime());
