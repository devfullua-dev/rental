// Лист очікування. Пропозиція утримує одиниці (unit_holds, kind = offer) під тим самим
// EXCLUDE-обмеженням, що й броні: одне місце фізично не може бути запропоноване двом одночасно.
import type { BookingTarget, OfferDecisionRequest, TimeZone, WaitlistEntry, WaitlistOffer } from "@rental/contracts";
import { allocate, blockedUntil, isOfferExpired, noShowAt, offerExpiresAt, queueOrder, quote } from "@rental/domain";
import { and, asc, eq, gt, inArray, lte, or } from "drizzle-orm";
import type { Tx } from "../client.ts";
import { bookings, kitParts, unitHolds, waitlistEntries, waitlistOffers } from "../schema.ts";
import { loadBooking, localTimes } from "./booking-dto.ts";
import type { FlowResult } from "./bookings.ts";
import { requestHash } from "./request-hash.ts";
import { type Effects, type FlowContext, type JoinWaitlistCommand, FlowError, availabilityTags, noEffects, pgCode, pgConstraint, withConflictRetry } from "./context.ts";
import { recordOutbox } from "./notifications.ts";
import { loadOccupancy, loadUnits } from "./occupancy.ts";
import { loadLocation, resolveTarget } from "./targets.ts";

type EntryRow = typeof waitlistEntries.$inferSelect;
type OfferRow = typeof waitlistOffers.$inferSelect;

const targetOf = (e: EntryRow): BookingTarget => (e.targetKind === "model" ? { kind: "model", modelId: e.modelId! } : { kind: "kit", kitId: e.kitId! });

export const toEntryDto = (e: EntryRow, zone: TimeZone): WaitlistEntry => ({
  id: e.id, status: e.status, locationId: e.locationId, target: targetOf(e), targetName: e.targetName,
  interval: { startsAt: e.startsAt.toISOString(), endsAt: e.endsAt.toISOString() }, local: localTimes(e.startsAt, e.endsAt, zone),
  createdAt: e.createdAt.toISOString(),
});

/** secondsLeft рахується за годинником сервера. */
export const toOfferDto = (o: OfferRow, now: Date): WaitlistOffer => ({
  id: o.id, entryId: o.entryId, status: o.status, offeredAt: o.offeredAt.toISOString(), expiresAt: o.expiresAt.toISOString(),
  secondsLeft: Math.max(0, Math.floor((o.expiresAt.getTime() - now.getTime()) / 1_000)),
});

export const joinWaitlist = async (ctx: FlowContext, userId: string, req: JoinWaitlistCommand): Promise<{ entry: WaitlistEntry; effects: Effects; replayed: boolean }> => {
  const start = new Date(req.interval.startsAt);
  const end = new Date(req.interval.endsAt);
  const hash = requestHash(req);
  const target = await resolveTarget(ctx.db, req.locationId, req.target);
  // Спершу повтор (той самий ключ — той самий результат), потім перевірка часу.
  const [earlier] = await ctx.db.select().from(waitlistEntries).where(and(eq(waitlistEntries.userId, userId), eq(waitlistEntries.idempotencyKey, req.idempotencyKey)));
  if (earlier) {
    if (earlier.requestHash !== hash) throw new FlowError("idempotency-conflict");
    return { entry: toEntryDto(earlier, target.location.timeZone), effects: noEffects(), replayed: true };
  }
  if (start.getTime() <= ctx.now.getTime()) throw new FlowError("booking-in-past");
  try {
    return await insertEntry(ctx, userId, req, hash, target, start, end);
  } catch (err) {
    // Паралельний запит з тим самим ключем встиг першим: той самий результат, а не помилка.
    if (pgConstraint(err) !== "waitlist_user_idempotency_uq") throw err;
    const [winner] = await ctx.db.select().from(waitlistEntries).where(and(eq(waitlistEntries.userId, userId), eq(waitlistEntries.idempotencyKey, req.idempotencyKey)));
    if (!winner) throw err;
    if (winner.requestHash !== hash) throw new FlowError("idempotency-conflict");
    return { entry: toEntryDto(winner, target.location.timeZone), effects: noEffects(), replayed: true };
  }
};

const insertEntry = async (
  ctx: FlowContext, userId: string, req: JoinWaitlistCommand, hash: string, target: Awaited<ReturnType<typeof resolveTarget>>, start: Date, end: Date,
): Promise<{ entry: WaitlistEntry; effects: Effects; replayed: boolean }> =>
  ctx.db.transaction(async (tx) => {
    const [existing] = await tx.select().from(waitlistEntries).where(and(eq(waitlistEntries.userId, userId), eq(waitlistEntries.idempotencyKey, req.idempotencyKey)));
    if (existing) {
      if (existing.requestHash !== hash) throw new FlowError("idempotency-conflict");
      return { entry: toEntryDto(existing, target.location.timeZone), effects: noEffects(), replayed: true };
    }
    const row = {
      id: ctx.newId(), userId, locationId: req.locationId, targetKind: req.target.kind,
      modelId: req.target.kind === "model" ? req.target.modelId : null, kitId: req.target.kind === "kit" ? req.target.kitId : null,
      targetName: target.targetName, startsAt: start, endsAt: end, contactName: req.contact.name, contactPhone: req.contact.phone,
      contactEmail: req.contact.email, status: "waiting" as const, idempotencyKey: req.idempotencyKey, requestHash: hash, createdAt: ctx.now,
    };
    try {
      await tx.insert(waitlistEntries).values(row);
    } catch (err) {
      // Частковий унікальний індекс: той самий клієнт уже в черзі на цей інтервал (інший ключ).
      // Порушення ключа ідемпотентності — паралельний повтор, його розбирає joinWaitlist.
      if (pgCode(err) === "23505" && pgConstraint(err) !== "waitlist_user_idempotency_uq") throw new FlowError("already-on-waitlist");
      throw err;
    }
    const effects = noEffects();
    // Можливо, місце вже є — воркер одразу спробує запропонувати.
    effects.released.push(...target.parts.map((p) => ({ locationId: req.locationId, modelId: p.modelId })));
    return { entry: toEntryDto(row, target.location.timeZone), effects, replayed: false };
  });

/** Задача воркера: звільнилось місце моделі — пропозиція першому підходящому в черзі. */
export const offerReleased = async (ctx: FlowContext, locationId: string, modelId: string): Promise<Effects> =>
  withConflictRetry(5, () =>
    ctx.db.transaction(async (tx) => {
      const effects = noEffects();
      const kitIds = (await tx.select({ kitId: kitParts.kitId }).from(kitParts).where(eq(kitParts.modelId, modelId))).map((k) => k.kitId);
      const entries = await tx
        .select()
        .from(waitlistEntries)
        .where(and(
          eq(waitlistEntries.locationId, locationId), eq(waitlistEntries.status, "waiting"), gt(waitlistEntries.startsAt, ctx.now),
          kitIds.length > 0 ? or(eq(waitlistEntries.modelId, modelId), inArray(waitlistEntries.kitId, kitIds)) : eq(waitlistEntries.modelId, modelId),
        ))
        .orderBy(asc(waitlistEntries.createdAt), asc(waitlistEntries.id));
      const ordered = queueOrder(entries.map((e) => ({ ...e, entryId: e.id })));
      for (const entry of ordered) {
        const target = await resolveTarget(tx, locationId, targetOf(entry));
        const unitList = await loadUnits(tx, locationId, target.parts.map((p) => p.modelId), { lock: true });
        const horizon = blockedUntil(entry.endsAt, Math.max(...target.parts.map((p) => p.maintenanceMinutes)));
        const occupancy = await loadOccupancy(tx, unitList.map((u) => u.id), entry.startsAt, horizon);
        const allocation = allocate({ parts: target.parts, units: unitList, occupancy, start: entry.startsAt, end: entry.endsAt });
        if (!allocation.ok) continue;
        const claimed = await tx.update(waitlistEntries).set({ status: "offered" }).where(and(eq(waitlistEntries.id, entry.id), eq(waitlistEntries.status, "waiting"))).returning({ id: waitlistEntries.id });
        if (claimed.length === 0) continue;
        const offerId = ctx.newId();
        const expiresAt = offerExpiresAt(ctx.now);
        await tx.insert(waitlistOffers).values({ id: offerId, entryId: entry.id, status: "pending", offeredAt: ctx.now, expiresAt, requestId: ctx.requestId });
        const maintenance = new Map(target.parts.map((p) => [p.modelId, p.maintenanceMinutes]));
        await tx.insert(unitHolds).values(allocation.assignments.map((a) => ({
          id: ctx.newId(), unitId: a.unitId, modelId: a.modelId, locationId, kind: "offer" as const, offerId,
          startsAt: entry.startsAt, blockedUntil: blockedUntil(entry.endsAt, maintenance.get(a.modelId)!), active: true,
        })));
        effects.notifications.push({ dedupeKey: `waitlist-offer:${offerId}`, userId: entry.userId, kind: "waitlist-offer", bookingId: null, offerId, money: null });
        effects.jobs.push({ name: "waitlist.expire-offer", key: offerId, data: { offerId }, runAt: expiresAt });
        effects.invalidate.push(...availabilityTags(locationId, target.parts.map((p) => p.modelId)));
        await recordOutbox(tx, ctx, effects);
        return effects;
      }
      return effects;
    }),
  );

/**
 * Записи черги, інтервал яких уже почався, — кінцевий стан «відмінено»: місце їм більше не запропонують
 * (регресія: такі записи лишались «очікує» назавжди й показувались у «Моїх бронях»). Умовний перехід — повтор нічого не змінює.
 */
export const lapseWaitlistEntries = async (ctx: FlowContext, limit: number): Promise<string[]> => {
  const due = await ctx.db.select({ id: waitlistEntries.id }).from(waitlistEntries)
    .where(and(eq(waitlistEntries.status, "waiting"), lte(waitlistEntries.startsAt, ctx.now)))
    .orderBy(asc(waitlistEntries.startsAt), asc(waitlistEntries.id)).limit(limit);
  if (due.length === 0) return [];
  const lapsed = await ctx.db.update(waitlistEntries).set({ status: "cancelled" })
    .where(and(inArray(waitlistEntries.id, due.map((d) => d.id)), eq(waitlistEntries.status, "waiting"), lte(waitlistEntries.startsAt, ctx.now)))
    .returning({ id: waitlistEntries.id });
  return lapsed.map((r) => r.id);
};

const lockOffer = async (tx: Tx, offerId: string) => {
  const [offer] = await tx.select().from(waitlistOffers).where(eq(waitlistOffers.id, offerId)).for("update");
  if (!offer) throw new FlowError("not-found");
  const [entry] = await tx.select().from(waitlistEntries).where(eq(waitlistEntries.id, offer.entryId)).for("update");
  return { offer, entry: entry! };
};

/** Звільнити утримання пропозиції, закрити запис і передати місце наступному. */
const closeOffer = async (tx: Tx, offer: OfferRow, entry: EntryRow, status: "declined" | "expired", effects: Effects) => {
  await tx.update(waitlistOffers).set({ status }).where(eq(waitlistOffers.id, offer.id));
  await tx.update(waitlistEntries).set({ status: "cancelled" }).where(eq(waitlistEntries.id, entry.id));
  const released = await tx.update(unitHolds).set({ active: false }).where(and(eq(unitHolds.offerId, offer.id), eq(unitHolds.active, true))).returning({ modelId: unitHolds.modelId });
  const modelIds = [...new Set(released.map((r) => r.modelId))];
  effects.released.push(...modelIds.map((m) => ({ locationId: entry.locationId, modelId: m })));
  effects.invalidate.push(...availabilityTags(entry.locationId, modelIds));
};

export const acceptOffer = async (ctx: FlowContext, userId: string, req: OfferDecisionRequest): Promise<FlowResult> =>
  ctx.db.transaction(async (tx) => {
    const { offer, entry } = await lockOffer(tx, req.offerId);
    if (entry.userId !== userId) throw new FlowError("forbidden");
    const hash = requestHash({ offerId: req.offerId });
    if (offer.status === "accepted" && offer.bookingId) {
      const [b] = await tx.select().from(bookings).where(eq(bookings.id, offer.bookingId));
      if (b!.idempotencyKey !== req.idempotencyKey) throw new FlowError("idempotency-conflict");
      return { booking: await loadBooking(tx, b!.id), effects: noEffects(), replayed: true };
    }
    // Інваріант на момент фіксації: пропозиція ще чинна.
    if (offer.status !== "pending" || isOfferExpired(offer.expiresAt, ctx.now)) throw new FlowError("offer-expired");
    // Пропозиція ще чинна, а інтервал уже почався: бронь у минулому не створюємо.
    if (entry.startsAt.getTime() <= ctx.now.getTime()) throw new FlowError("booking-in-past");
    const target = await resolveTarget(tx, entry.locationId, targetOf(entry));
    const price = quote({ parts: target.priced, discountPercent: target.discountPercent, start: entry.startsAt, end: entry.endsAt, zone: target.location.timeZone });
    const id = ctx.newId();
    // Прийняття пропозиції — вже підтвердження клієнтом, тож бронь одразу «підтверджена».
    // Той самий ключ уже має інша бронь клієнта: явний конфлікт, а не 500 від унікального індексу.
    const [sameKey] = await tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.userId, userId), eq(bookings.idempotencyKey, req.idempotencyKey)));
    if (sameKey) throw new FlowError("idempotency-conflict");
    await tx.insert(bookings).values({
      id, userId, locationId: entry.locationId, targetKind: entry.targetKind, modelId: entry.modelId, kitId: entry.kitId,
      targetName: entry.targetName, status: "confirmed", startsAt: entry.startsAt, endsAt: entry.endsAt, quote: price,
      contactName: entry.contactName, contactPhone: entry.contactPhone, contactEmail: entry.contactEmail,
      idempotencyKey: req.idempotencyKey, requestHash: hash, requestId: ctx.requestId, createdAt: ctx.now, confirmBy: ctx.now,
    });
    await tx.update(unitHolds).set({ kind: "booking", bookingId: id, offerId: null }).where(and(eq(unitHolds.offerId, offer.id), eq(unitHolds.active, true)));
    await tx.update(waitlistOffers).set({ status: "accepted", bookingId: id }).where(eq(waitlistOffers.id, offer.id));
    await tx.update(waitlistEntries).set({ status: "booked" }).where(eq(waitlistEntries.id, entry.id));
    const effects = noEffects();
    effects.notifications.push({ dedupeKey: `booking-confirmed:${id}`, userId, kind: "booking-confirmed", bookingId: id, offerId: null, money: null });
    effects.jobs.push({ name: "booking.mark-no-show", key: id, data: { bookingId: id }, runAt: noShowAt(entry.startsAt) });
    effects.invalidate.push(...availabilityTags(entry.locationId, target.parts.map((p) => p.modelId)));
    await recordOutbox(tx, ctx, effects);
    return { booking: await loadBooking(tx, id), effects, replayed: false };
  });

export const declineOffer = async (ctx: FlowContext, userId: string, req: OfferDecisionRequest): Promise<{ entry: WaitlistEntry; effects: Effects }> =>
  ctx.db.transaction(async (tx) => {
    const { offer, entry } = await lockOffer(tx, req.offerId);
    if (entry.userId !== userId) throw new FlowError("forbidden");
    const zone = (await loadLocation(tx, entry.locationId)).timeZone;
    if (offer.status === "declined") return { entry: toEntryDto(entry, zone), effects: noEffects() };
    if (offer.status !== "pending" || isOfferExpired(offer.expiresAt, ctx.now)) throw new FlowError("offer-expired");
    const effects = noEffects();
    await closeOffer(tx, offer, entry, "declined", effects);
    return { entry: { ...toEntryDto(entry, zone), status: "cancelled" }, effects };
  });

/** Задача воркера: пропозиція не прийнята за 30 хвилин — місце переходить наступному. Повтор — no-op. */
export const expireOffer = async (ctx: FlowContext, offerId: string): Promise<Effects> =>
  ctx.db.transaction(async (tx) => {
    const { offer, entry } = await lockOffer(tx, offerId);
    const effects = noEffects();
    if (offer.status !== "pending" || !isOfferExpired(offer.expiresAt, ctx.now)) return effects;
    await closeOffer(tx, offer, entry, "expired", effects);
    effects.notifications.push({ dedupeKey: `waitlist-offer-expired:${offerId}`, userId: entry.userId, kind: "waitlist-offer-expired", bookingId: null, offerId, money: null });
    await recordOutbox(tx, ctx, effects);
    return effects;
  });
