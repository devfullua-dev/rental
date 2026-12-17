// Перетворення рядків бази на контракт Booking.
import type { Booking, BookingTarget, TimeZone } from "@rental/contracts";
import { settleDeposit, toLocalDateTime } from "@rental/domain";
import { asc, eq, inArray } from "drizzle-orm";
import type { Db, Tx } from "../client.ts";
import { bookings, locations, penalties, unitHolds, units } from "../schema.ts";
import { FlowError } from "./context.ts";

type BookingRow = typeof bookings.$inferSelect;

const targetOf = (b: BookingRow): BookingTarget =>
  b.targetKind === "model" ? { kind: "model", modelId: b.modelId! } : { kind: "kit", kitId: b.kitId! };

export const localTimes = (start: Date, end: Date, timeZone: TimeZone) => ({
  startsAt: toLocalDateTime(start, timeZone), endsAt: toLocalDateTime(end, timeZone), timeZone,
});

/**
 * Одиниці броні. Поки бронь жива — лише активні утримання: зняте (ремонт, «під загрозою») — не її одиниця
 * (регресія: після restoreAtRisk бронь показувала і зламану, і нову одиницю). Завершена бронь показує активні,
 * а якщо їх немає (відміна) — ті, що були.
 */
const LIVE = new Set(["created", "confirmed", "issued"]);
const itemsOf = <T extends { active: boolean }>(status: string, own: readonly T[]): readonly T[] => {
  const active = own.filter((i) => i.active);
  return LIVE.has(status) || active.length > 0 ? active : own;
};

export const toBookingDtos = async (db: Db | Tx, rows: readonly BookingRow[]): Promise<Booking[]> => {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const items = await db
    .select({ bookingId: unitHolds.bookingId, active: unitHolds.active, modelId: unitHolds.modelId, unitId: unitHolds.unitId, inventoryNumber: units.inventoryNumber })
    .from(unitHolds)
    .innerJoin(units, eq(units.id, unitHolds.unitId))
    .where(inArray(unitHolds.bookingId, ids))
    .orderBy(asc(units.inventoryNumber));
  const zones = new Map((await db.select({ id: locations.id, timeZone: locations.timeZone }).from(locations).where(inArray(locations.id, [...new Set(rows.map((r) => r.locationId))]))).map((l) => [l.id, l.timeZone]));
  const pens = await db.select().from(penalties).where(inArray(penalties.bookingId, ids)).orderBy(asc(penalties.createdAt), asc(penalties.id));
  return rows.map((b) => {
    const own = pens.filter((p) => p.bookingId === b.id);
    const holdsDeposit = b.status === "issued" || b.status === "returned";
    return {
      id: b.id,
      status: b.status,
      atRisk: b.atRisk,
      cancelReason: b.cancelReason,
      locationId: b.locationId,
      target: targetOf(b),
      targetName: b.targetName,
      interval: { startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString() },
      local: localTimes(b.startsAt, b.endsAt, zones.get(b.locationId)!),
      quote: b.quote,
      items: itemsOf(b.status, items.filter((i) => i.bookingId === b.id)).map(({ modelId, unitId, inventoryNumber }) => ({ modelId, unitId, inventoryNumber })),
      contact: { name: b.contactName, phone: b.contactPhone, email: b.contactEmail },
      createdAt: b.createdAt.toISOString(),
      confirmBy: b.confirmBy.toISOString(),
      issuedAt: b.issuedAt?.toISOString() ?? null,
      returnedAt: b.returnedAt?.toISOString() ?? null,
      retainedMinor: b.retainedMinor,
      penalties: own.map((p) => ({ id: p.id, kind: p.kind, amountMinor: p.amountMinor, createdAt: p.createdAt.toISOString() })),
      deposit: holdsDeposit ? settleDeposit(b.quote, own.map((p) => p.amountMinor)) : null,
    };
  });
};

export const loadBookingRow = async (db: Db | Tx, id: string, lock = false): Promise<BookingRow> => {
  const q = db.select().from(bookings).where(eq(bookings.id, id));
  const [row] = lock ? await q.for("update") : await q;
  if (!row) throw new FlowError("not-found");
  return row;
};

export const loadBooking = async (db: Db | Tx, id: string): Promise<Booking> => {
  const [dto] = await toBookingDtos(db, [await loadBookingRow(db, id)]);
  return dto!;
};
