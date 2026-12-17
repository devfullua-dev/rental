// Детермінований сід. Усі броні створюються і змінюються тими самими потоками, що й реальні,
// у хронологічному порядку з модельованим «зараз». Структура даних залежить лише від якоря часу.
import type { BookingTarget, TimeZone } from "@rental/contracts";
import { HOUR_MS, MINUTE_MS, addLocalDays, addLocalDaysToDate, localDateOf, startOfLocalDate } from "@rental/domain";
import { eq } from "drizzle-orm";
import type { Db } from "../client.ts";
import {
  type Effects, type FlowContext, FlowError, autoCancelUnconfirmed, cancelBooking, confirmBooking, createBooking,
  deliverNotification, fineBooking, issueBooking, markNoShow, receiveBooking, sendToRepair,
} from "../flows/index.ts";
import * as s from "../schema.ts";
import { CLIENTS, KITS, LOCATIONS, MODELS, USERS, modelId, sid } from "./reference-data.ts";

export const PLANNED_BOOKINGS = 230;

/** Детермінований генератор псевдовипадкових чисел (mulberry32). */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};

export const isSeeded = async (db: Db): Promise<boolean> => (await db.select({ id: s.locations.id }).from(s.locations).limit(1)).length > 0;

/** Видалення всіх даних у порядку зовнішніх ключів (без сирого SQL), разом з outbox: інакше недоставлені записи посилаються на броні, яких уже немає. */
export const resetData = async (db: Db): Promise<void> => {
  await db.transaction(async (tx) => {
    for (const table of [s.notificationOutbox, s.notifications, s.unitHolds, s.penalties, s.waitlistOffers, s.waitlistEntries, s.bookings, s.sessions, s.kitParts, s.kits, s.tariffs, s.units, s.users, s.models, s.locations]) {
      await tx.delete(table);
    }
  });
};

export const seedReference = async (db: Db): Promise<void> => {
  await db.transaction(async (tx) => {
    await tx.insert(s.locations).values(LOCATIONS);
    await tx.insert(s.models).values(MODELS.map(({ id, name, category, description }) => ({ id, name, category, description })));
    await tx.insert(s.tariffs).values(
      LOCATIONS.flatMap((loc, li) =>
        MODELS.map((m) => {
          // Гривні → копійки (×100); у Варшаві ціни в злотих = гривні / 10 → гроші (×10).
          const k = li === 0 ? 100 : 10;
          return {
            modelId: m.id, locationId: loc.id, currency: loc.currency, day1: m.rates[0] * k, days2to6: m.rates[1] * k, days7plus: m.rates[2] * k,
            weekendPercent: m.weekendPercent, deposit: m.depositHryvnias * k, lateFeePerHour: m.lateFeePerHour * k, maintenanceMinutes: m.maintenanceMinutes,
          };
        }),
      ),
    );
    let n = 0;
    await tx.insert(s.units).values(
      LOCATIONS.flatMap((loc, li) =>
        MODELS.flatMap((m) =>
          Array.from({ length: m.units[li]! }, (_, i) => {
            n += 1;
            return { id: sid(5, n), modelId: m.id, locationId: loc.id, inventoryNumber: `${li === 0 ? "KV" : "WA"}-${m.key.toUpperCase()}-${String(i + 1).padStart(2, "0")}` };
          }),
        ),
      ),
    );
    await tx.insert(s.kits).values(KITS.map(({ id, name, discountPercent }) => ({ id, name, discountPercent })));
    await tx.insert(s.kitParts).values(KITS.flatMap((k) => k.parts.map(([key, quantity]) => ({ kitId: k.id, modelId: modelId(key), quantity }))));
    await tx.insert(s.users).values(USERS);
  });
};

interface SeedEvent {
  at: Date;
  order: number;
  run: (ctx: FlowContext) => Promise<Effects | null>;
}

export interface SeedReport {
  bookings: number;
  byStatus: Record<string, number>;
  skipped: number;
}

/** Якір: початок поточної години — сід однаковий для того самого якоря. */
export const seedAnchor = (now: Date): Date => new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);

export const seedBookings = async (db: Db, anchor: Date): Promise<SeedReport> => {
  const random = rng(20_261_216);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
  let idCounter = 0;
  const newId = () => sid(9, ++idCounter);
  const events: SeedEvent[] = [];
  const created = new Map<number, string>();
  const at = (ms: number) => new Date(ms);
  const anchorMs = anchor.getTime();
  const staffOf = (locIndex: number) => ({ id: USERS[3 + locIndex]!.id, locationId: LOCATIONS[locIndex]!.id });

  for (let i = 0; i < PLANNED_BOOKINGS; i += 1) {
    const li = i % 2;
    const loc = LOCATIONS[li]!;
    const zone: TimeZone = loc.timeZone;
    const client = pick(CLIENTS);
    const target: BookingTarget = random() < 0.2 ? { kind: "kit", kitId: pick(KITS).id } : { kind: "model", modelId: pick(MODELS).id };
    const day = addLocalDaysToDate(localDateOf(anchor, zone), Math.floor(random() * 60) - 30, zone);
    const start = at(startOfLocalDate(day, zone).getTime() + (9 + Math.floor(random() * 4)) * HOUR_MS);
    const end = addLocalDays(start, pick([1, 1, 1, 2, 2, 3, 4, 7]), zone);
    const fate = random();
    const future = start.getTime() > anchorMs;
    // Майбутні броні створені до якоря; частина — щойно, ще не підтверджені (статус «створена»).
    const pending = future && fate < 0.06;
    const createdAt = pending
      ? at(anchorMs - (10 + Math.floor(random() * 90)) * MINUTE_MS)
      : future
        ? at(anchorMs - (2 + random() * 14 * 24) * HOUR_MS)
        : at(start.getTime() - (1 + random() * 9) * 24 * HOUR_MS);
    if (createdAt.getTime() >= start.getTime()) continue;
    const late = random() < 0.3 ? (1 + Math.floor(random() * 30)) * HOUR_MS : -20 * MINUTE_MS;
    const fined = random() < 0.15;
    const userId = client.id;
    const add = (when: number, run: (ctx: FlowContext, id: string) => Promise<Effects | null>) => {
      if (when <= anchorMs) events.push({ at: at(when), order: i, run: (ctx) => (created.has(i) ? run(ctx, created.get(i)!) : Promise.resolve(null)) });
    };

    events.push({
      at: createdAt, order: i,
      run: async (ctx) => {
        const r = await createBooking(ctx, userId, {
          idempotencyKey: sid(8, i + 1), locationId: loc.id, target, interval: { startsAt: start.toISOString(), endsAt: end.toISOString() },
          contact: { name: client.name, phone: `+38067${String(1_000_000 + i).slice(-7)}`, email: `client${USERS.indexOf(client) + 1}@example.com` },
        });
        created.set(i, r.booking.id);
        return r.effects;
      },
    });
    const t0 = createdAt.getTime();
    if (pending) continue;
    if (fate < 0.12) add(t0 + 2 * HOUR_MS, (ctx, id) => autoCancelUnconfirmed(ctx, id));
    else if (fate < 0.2) {
      add(t0 + 30 * MINUTE_MS, async (ctx, id) => (await confirmBooking(ctx, userId, id)).effects);
      add(Math.min(t0 + 24 * HOUR_MS, start.getTime() - HOUR_MS), async (ctx, id) => (await cancelBooking(ctx, userId, id)).effects);
    } else {
      add(t0 + 30 * MINUTE_MS, async (ctx, id) => (await confirmBooking(ctx, userId, id)).effects);
      if (fate < 0.27) add(start.getTime() + 3 * HOUR_MS, (ctx, id) => markNoShow(ctx, id));
      else {
        add(start.getTime() + 10 * MINUTE_MS, async (ctx, id) => (await issueBooking(ctx, staffOf(li), id)).effects);
        const back = end.getTime() + late;
        if (fined) add(back, async (ctx, id) => (await fineBooking(ctx, staffOf(li), { idempotencyKey: sid(7, i + 1), bookingId: id, kind: "cleaning", amountMinor: li === 0 ? 20_000 : 2_000 })).effects);
        add(back + 1, async (ctx, id) => (await receiveBooking(ctx, staffOf(li), id)).effects);
      }
    }
  }
  // Одна SUP-дошка в Києві в ремонті з позавчора — з переназначенням її броней.
  events.push({ at: at(anchorMs - 2 * 24 * HOUR_MS), order: PLANNED_BOOKINGS, run: async (ctx) => {
    const [sup] = await db.select({ id: s.units.id }).from(s.units).where(eq(s.units.inventoryNumber, "KV-SUP-01"));
    return (await sendToRepair(ctx, staffOf(0), sup!.id)).effects;
  } });

  events.sort((a, b) => a.at.getTime() - b.at.getTime() || a.order - b.order);
  let skipped = 0;
  for (const ev of events) {
    const ctx: FlowContext = { db, now: ev.at, requestId: "seed", newId };
    try {
      const effects = await ev.run(ctx);
      for (const n of effects?.notifications ?? []) await deliverNotification(db, { ...n, requestId: "seed" }, ev.at);
    } catch (err) {
      // Нестача одиниць чи недопустимий перехід — звичайний результат потоку, а не збій сиду.
      if (!(err instanceof FlowError)) throw err;
      skipped += 1;
    }
  }

  const rows = await db.select({ status: s.bookings.status }).from(s.bookings);
  const byStatus: Record<string, number> = {};
  for (const r of rows) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  return { bookings: rows.length, byStatus, skipped };
};

export type SeedMode = "if-empty" | "reset" | "skip";

export const runSeed = async (db: Db, now: Date, mode: SeedMode): Promise<SeedReport | null> => {
  if (mode === "skip") return null;
  if (mode === "reset") await resetData(db);
  else if (await isSeeded(db)) return null;
  await seedReference(db);
  return seedBookings(db, seedAnchor(now));
};
