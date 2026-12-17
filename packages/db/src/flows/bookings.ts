// Потоки клієнта: створення, підтвердження, відміна; автоматичні: авто-відміна, «не прийшов».
// Кожен потік — одна транзакція; повтор безпечний (умовні переходи + унікальні ключі в базі).
import type { Booking, CancellationQuote } from "@rental/contracts";
import {
  allocate, blockedUntil, cancellationTerms, clientCanCancel, confirmDeadline, noShowAt, quote,
  shouldAutoCancel, shouldMarkNoShow,
} from "@rental/domain";
import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { Db, Tx } from "../client.ts";
import { bookings, unitHolds } from "../schema.ts";
import { loadBooking, loadBookingRow } from "./booking-dto.ts";
import { type CreateBookingCommand, type Effects, type FlowContext, FlowError, availabilityTags, noEffects, withConflictRetry } from "./context.ts";
import { recordOutbox } from "./notifications.ts";
import { loadOccupancy, loadUnits } from "./occupancy.ts";
import { resolveTarget } from "./targets.ts";

const stable = (v: unknown): string =>
  v && typeof v === "object" && !Array.isArray(v)
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`
    : JSON.stringify(v);

export const requestHash = (body: unknown): string => createHash("sha256").update(stable(body)).digest("hex");

export interface FlowResult {
  booking: Booking;
  effects: Effects;
  /** true — повтор з тим самим ключем: повернуто попередній результат без нових ефектів. */
  replayed: boolean;
}

const MAX_ATTEMPTS = 5;

export const createBooking = async (ctx: FlowContext, userId: string, req: CreateBookingCommand): Promise<FlowResult> => {
  const start = new Date(req.interval.startsAt);
  const end = new Date(req.interval.endsAt);
  const hash = requestHash(req);
  // Спершу повтор: той самий ключ повертає той самий результат, навіть якщо час початку вже минув
  // (регресія: відповідь загубилась, браузер повторив запит після початку броні й отримав booking-in-past).
  const earlier = await findReplay(ctx.db, userId, req.idempotencyKey, hash);
  if (earlier) return earlier;
  if (start.getTime() <= ctx.now.getTime()) throw new FlowError("booking-in-past");
  const target = await resolveTarget(ctx.db, req.locationId, req.target);
  const price = quote({ parts: target.priced, discountPercent: target.discountPercent, start, end, zone: target.location.timeZone });
  const modelIds = target.parts.map((p) => p.modelId);
  const maintenance = new Map(target.parts.map((p) => [p.modelId, p.maintenanceMinutes]));

  return withConflictRetry(MAX_ATTEMPTS, () =>
    ctx.db.transaction(async (tx) => {
      const unitList = await loadUnits(tx, req.locationId, modelIds, { lock: "update" });
      // Повтор перевіряється вже під блокуванням: паралельний запит з тим самим ключем міг зафіксуватись,
      // поки ця транзакція чекала (регресія: другий отримував unit-unavailable замість тієї самої броні).
      const replay = await findReplay(tx, userId, req.idempotencyKey, hash);
      if (replay) return replay;
      const horizon = blockedUntil(end, Math.max(...target.parts.map((p) => p.maintenanceMinutes)));
      const occupancy = await loadOccupancy(tx, unitList.map((u) => u.id), start, horizon);
      const allocation = allocate({ parts: target.parts, units: unitList, occupancy, start, end });
      if (!allocation.ok) throw new FlowError("unit-unavailable", allocation.missing);

      const id = ctx.newId();
      const inserted = await tx
        .insert(bookings)
        .values({
          id, userId, locationId: req.locationId, targetKind: req.target.kind,
          modelId: req.target.kind === "model" ? req.target.modelId : null,
          kitId: req.target.kind === "kit" ? req.target.kitId : null,
          targetName: target.targetName, status: "created", startsAt: start, endsAt: end, quote: price,
          contactName: req.contact.name, contactPhone: req.contact.phone, contactEmail: req.contact.email,
          idempotencyKey: req.idempotencyKey, requestHash: hash, requestId: ctx.requestId,
          createdAt: ctx.now, confirmBy: confirmDeadline(ctx.now),
        })
        .onConflictDoNothing({ target: [bookings.userId, bookings.idempotencyKey] })
        .returning({ id: bookings.id });
      if (inserted.length === 0) {
        // Паралельний запит з тим самим ключем встиг першим — повертаємо його результат.
        const again = await findReplay(tx, userId, req.idempotencyKey, hash);
        if (again) return again;
        throw new FlowError("idempotency-conflict");
      }

      await tx.insert(unitHolds).values(
        allocation.assignments.map((a) => ({
          id: ctx.newId(),
          unitId: a.unitId, modelId: a.modelId, locationId: req.locationId, kind: "booking" as const, bookingId: id,
          startsAt: start, blockedUntil: blockedUntil(end, maintenance.get(a.modelId)!), active: true,
        })),
      );

      const effects = noEffects();
      effects.notifications.push({ dedupeKey: `booking-created:${id}`, userId, kind: "booking-created", bookingId: id, offerId: null, money: null });
      effects.jobs.push({ name: "booking.expire-unconfirmed", key: id, data: { bookingId: id }, runAt: confirmDeadline(ctx.now) });
      effects.invalidate.push(...availabilityTags(req.locationId, modelIds));
      await recordOutbox(tx, ctx, effects);
      return { booking: await loadBooking(tx, id), effects, replayed: false };
    }),
  );
};

const findReplay = async (tx: Db | Tx, userId: string, key: string, hash: string): Promise<FlowResult | null> => {
  const [existing] = await tx.select().from(bookings).where(and(eq(bookings.userId, userId), eq(bookings.idempotencyKey, key)));
  if (!existing) return null;
  if (existing.requestHash !== hash) throw new FlowError("idempotency-conflict");
  return { booking: await loadBooking(tx, existing.id), effects: noEffects(), replayed: true };
};

const ownBooking = async (tx: Tx, userId: string, bookingId: string) => {
  const row = await loadBookingRow(tx, bookingId, true);
  if (row.userId !== userId) throw new FlowError("forbidden");
  return row;
};

/** Звільнення одиниць броні та ефекти для листа очікування й кешу. */
const releaseHolds = async (tx: Tx, bookingId: string, locationId: string, effects: Effects) => {
  const released = await tx
    .update(unitHolds)
    .set({ active: false })
    .where(and(eq(unitHolds.bookingId, bookingId), eq(unitHolds.active, true)))
    .returning({ modelId: unitHolds.modelId });
  const modelIds = [...new Set(released.map((r) => r.modelId))];
  effects.released.push(...modelIds.map((modelId) => ({ locationId, modelId })));
  effects.invalidate.push(...availabilityTags(locationId, modelIds));
};

export const confirmBooking = async (ctx: FlowContext, userId: string, bookingId: string): Promise<FlowResult> =>
  ctx.db.transaction(async (tx) => {
    const row = await ownBooking(tx, userId, bookingId);
    if (row.status === "confirmed") return { booking: await loadBooking(tx, bookingId), effects: noEffects(), replayed: true };
    // Інваріант перевіряється в момент фіксації: дедлайн підтвердження міг минути.
    if (row.status !== "created" || ctx.now.getTime() >= row.confirmBy.getTime()) throw new FlowError("invalid-transition");
    await tx.update(bookings).set({ status: "confirmed", version: row.version + 1 }).where(eq(bookings.id, bookingId));
    const effects = noEffects();
    effects.notifications.push({ dedupeKey: `booking-confirmed:${bookingId}`, userId, kind: "booking-confirmed", bookingId, offerId: null, money: null });
    effects.jobs.push({ name: "booking.mark-no-show", key: bookingId, data: { bookingId }, runAt: noShowAt(row.startsAt) });
    await recordOutbox(tx, ctx, effects);
    return { booking: await loadBooking(tx, bookingId), effects, replayed: false };
  });

export const getCancellationQuote = async (ctx: FlowContext, userId: string, bookingId: string): Promise<CancellationQuote> => {
  const row = await loadBookingRow(ctx.db, bookingId);
  if (row.userId !== userId) throw new FlowError("forbidden");
  if (!clientCanCancel(row.status)) throw new FlowError("invalid-transition");
  const terms = cancellationTerms(row.quote, row.startsAt, ctx.now);
  return { bookingId, free: terms.free, currency: row.quote.currency, retainedMinor: terms.retainedMinor };
};

export const cancelBooking = async (ctx: FlowContext, userId: string, bookingId: string): Promise<FlowResult> =>
  ctx.db.transaction(async (tx) => {
    const row = await ownBooking(tx, userId, bookingId);
    if (row.status === "cancelled" && row.cancelReason === "client") {
      return { booking: await loadBooking(tx, bookingId), effects: noEffects(), replayed: true };
    }
    if (!clientCanCancel(row.status)) throw new FlowError("invalid-transition");
    const terms = cancellationTerms(row.quote, row.startsAt, ctx.now);
    await tx
      .update(bookings)
      .set({ status: "cancelled", cancelReason: "client", retainedMinor: terms.retainedMinor, atRisk: false, version: row.version + 1 })
      .where(eq(bookings.id, bookingId));
    const effects = noEffects();
    await releaseHolds(tx, bookingId, row.locationId, effects);
    effects.notifications.push({
      dedupeKey: `booking-cancelled:${bookingId}`, userId, kind: "booking-cancelled", bookingId, offerId: null,
      money: { amountMinor: terms.retainedMinor, currency: row.quote.currency },
    });
    await recordOutbox(tx, ctx, effects);
    return { booking: await loadBooking(tx, bookingId), effects, replayed: false };
  });

/** Задача воркера: відміна непідтвердженої за 2 години броні. Повтор — no-op. */
export const autoCancelUnconfirmed = async (ctx: FlowContext, bookingId: string): Promise<Effects> =>
  ctx.db.transaction(async (tx) => {
    const row = await loadBookingRow(tx, bookingId, true);
    const effects = noEffects();
    if (!shouldAutoCancel(row.status, row.createdAt, ctx.now)) return effects;
    await tx.update(bookings).set({ status: "cancelled", cancelReason: "unconfirmed", version: row.version + 1 }).where(eq(bookings.id, bookingId));
    await releaseHolds(tx, bookingId, row.locationId, effects);
    effects.notifications.push({ dedupeKey: `booking-auto-cancelled:${bookingId}`, userId: row.userId, kind: "booking-auto-cancelled", bookingId, offerId: null, money: null });
    await recordOutbox(tx, ctx, effects);
    return effects;
  });

/** Задача воркера: «не прийшов» через 3 години після початку. Повтор — no-op. */
export const markNoShow = async (ctx: FlowContext, bookingId: string): Promise<Effects> =>
  ctx.db.transaction(async (tx) => {
    const row = await loadBookingRow(tx, bookingId, true);
    const effects = noEffects();
    if (!shouldMarkNoShow(row.status, row.startsAt, ctx.now)) return effects;
    await tx.update(bookings).set({ status: "no-show", atRisk: false, version: row.version + 1 }).where(eq(bookings.id, bookingId));
    await releaseHolds(tx, bookingId, row.locationId, effects);
    effects.notifications.push({ dedupeKey: `booking-no-show:${bookingId}`, userId: row.userId, kind: "booking-no-show", bookingId, offerId: null, money: null });
    await recordOutbox(tx, ctx, effects);
    return effects;
  });
