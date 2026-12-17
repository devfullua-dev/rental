// Потоки клієнта на справжньому PostgreSQL.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FlowError, pendingOutbox, autoCancelUnconfirmed, cancelBooking, confirmBooking, createBooking, deliverNotification, getCancellationQuote, markNoShow, notificationId, schema,
} from "../src/index.ts";
import { type TestDb, startPostgres } from "./containers.ts";
import { IDS, bookingRequest, clientId, ctxAt, seedFixture } from "./fixture.ts";

let t: TestDb;
const NOW = "2026-06-01T08:00:00Z";

const slug = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (err) {
    if (err instanceof FlowError) return err.slug;
    throw err;
  }
};

beforeAll(async () => {
  t = await startPostgres();
  await seedFixture(t);
}, 240_000);
afterAll(async () => t?.stop());

describe("створення броні", () => {
  it("модель: одиницю призначає система, ціна зафіксована", async () => {
    const r = await createBooking(ctxAt(t, NOW), clientId(1), bookingRequest("2026-06-03T07:00:00Z", "2026-06-04T07:00:00Z"));
    expect(r.booking).toMatchObject({ status: "created", items: [{ inventoryNumber: "K-001" }], quote: { totalMinor: 80_000 } });
    expect(r.effects.jobs.map((j) => j.name)).toEqual(["booking.expire-unconfirmed"]);
  });
  it("повтор з тим самим ключем повертає той самий результат без нових ефектів", async () => {
    const req = bookingRequest("2026-06-05T07:00:00Z", "2026-06-06T07:00:00Z");
    const first = await createBooking(ctxAt(t, NOW), clientId(2), req);
    const again = await createBooking(ctxAt(t, NOW), clientId(2), req);
    expect(again).toMatchObject({ replayed: true, booking: { id: first.booking.id } });
    expect(again.effects.notifications).toEqual([]);
    expect(await slug(createBooking(ctxAt(t, NOW), clientId(2), { ...req, contact: { ...req.contact, name: "Інша" } }))).toBe("idempotency-conflict");
  });
  it("інтервал у минулому — помилка", async () => {
    expect(await slug(createBooking(ctxAt(t, NOW), clientId(3), bookingRequest("2026-05-31T07:00:00Z", "2026-06-02T07:00:00Z")))).toBe("booking-in-past");
  });
  it("50 одночасних броней останньої одиниці — успішна рівно одна", async () => {
    // Одна байдарка вже зайнята на цей інтервал — лишається остання.
    await createBooking(ctxAt(t, NOW), clientId(4), bookingRequest("2026-06-10T07:00:00Z", "2026-06-11T07:00:00Z"));
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) => createBooking(ctxAt(t, NOW), clientId(i + 10), bookingRequest("2026-06-10T07:00:00Z", "2026-06-11T07:00:00Z"))),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason);
    expect(ok).toHaveLength(1);
    expect(refused).toHaveLength(49);
    for (const e of refused) expect(e).toMatchObject({ slug: "unit-unavailable", missing: [{ modelId: IDS.kayak, required: 1, available: 0 }] });
  });
  it("комплект з нестачею однієї частини — нічого не заброньовано, відповідь каже, чого бракує", async () => {
    const paddleOnly = bookingRequest("2026-06-20T07:00:00Z", "2026-06-21T07:00:00Z", { kind: "model", modelId: IDS.paddle });
    await createBooking(ctxAt(t, NOW), clientId(5), paddleOnly);
    const before = await t.db.select().from(schema.unitHolds);
    const err = await createBooking(ctxAt(t, NOW), clientId(6), bookingRequest("2026-06-20T07:00:00Z", "2026-06-21T07:00:00Z", { kind: "kit", kitId: IDS.kit })).catch((e: unknown) => e);
    expect(err).toMatchObject({ slug: "unit-unavailable", missing: [{ modelId: IDS.paddle, required: 2, available: 1 }] });
    expect(await t.db.select().from(schema.unitHolds)).toHaveLength(before.length);
  });
});

describe("життєвий цикл", () => {
  it("підтвердження, відміна з утриманням, звільнення одиниці", async () => {
    const { booking } = await createBooking(ctxAt(t, NOW), clientId(7), bookingRequest("2026-06-02T07:00:00Z", "2026-06-03T07:00:00Z"));
    const confirmed = await confirmBooking(ctxAt(t, "2026-06-01T09:00:00Z"), clientId(7), booking.id);
    expect(confirmed.booking.status).toBe("confirmed");
    expect(confirmed.effects.jobs[0]).toMatchObject({ name: "booking.mark-no-show", runAt: new Date("2026-06-02T10:00:00Z") });
    expect(await slug(confirmBooking(ctxAt(t, NOW), clientId(8), booking.id))).toBe("forbidden");
    expect(await getCancellationQuote(ctxAt(t, "2026-06-01T10:00:00Z"), clientId(7), booking.id)).toMatchObject({ free: false, retainedMinor: 80_000 });
    const cancelled = await cancelBooking(ctxAt(t, "2026-06-01T10:00:00Z"), clientId(7), booking.id);
    expect(cancelled.booking).toMatchObject({ status: "cancelled", cancelReason: "client", retainedMinor: 80_000 });
    expect(cancelled.effects.released).toEqual([{ locationId: IDS.loc, modelId: IDS.kayak }]);
    expect((await cancelBooking(ctxAt(t, "2026-06-01T10:05:00Z"), clientId(7), booking.id)).replayed).toBe(true);
  });
  it("авто-відміна і «не прийшов» спрацьовують рівно раз і лише після дедлайну", async () => {
    const a = await createBooking(ctxAt(t, NOW), clientId(9), bookingRequest("2026-06-25T07:00:00Z", "2026-06-26T07:00:00Z"));
    expect((await autoCancelUnconfirmed(ctxAt(t, "2026-06-01T09:59:00Z"), a.booking.id)).notifications).toEqual([]);
    expect((await autoCancelUnconfirmed(ctxAt(t, "2026-06-01T10:00:00Z"), a.booking.id)).notifications).toHaveLength(1);
    expect((await autoCancelUnconfirmed(ctxAt(t, "2026-06-01T10:01:00Z"), a.booking.id)).notifications).toEqual([]);

    const b = await createBooking(ctxAt(t, NOW), clientId(9), bookingRequest("2026-06-26T07:00:00Z", "2026-06-27T07:00:00Z"));
    await confirmBooking(ctxAt(t, NOW), clientId(9), b.booking.id);
    expect((await markNoShow(ctxAt(t, "2026-06-26T09:59:00Z"), b.booking.id)).notifications).toEqual([]);
    expect((await markNoShow(ctxAt(t, "2026-06-26T10:00:00Z"), b.booking.id)).released).toHaveLength(1);
    expect((await markNoShow(ctxAt(t, "2026-06-26T11:00:00Z"), b.booking.id)).notifications).toEqual([]);
  });
});

describe("уведомлення", () => {
  it("рівно один раз за dedupeKey", async () => {
    const data = { dedupeKey: "x:1", userId: clientId(1), kind: "booking-created" as const, bookingId: null, offerId: null, money: null, requestId: "r" };
    expect(await deliverNotification(t.db, data, new Date(NOW))).toBe(true);
    expect(await deliverNotification(t.db, data, new Date(NOW))).toBe(false);
  });

  it("паралельна доставка (задача + reconciler): рівно один запис, без помилок унікальності", async () => {
    const data = { dedupeKey: "x:parallel", userId: clientId(2), kind: "booking-created" as const, bookingId: null, offerId: null, money: null, requestId: "r" };
    const results = await Promise.all(Array.from({ length: 20 }, () => deliverNotification(t.db, data, new Date(NOW))));
    expect(results.filter(Boolean)).toHaveLength(1);
    const rows = (await t.db.select().from(schema.notifications)).filter((n) => n.dedupeKey === "x:parallel");
    expect(rows.map((n) => n.id)).toEqual([notificationId("x:parallel")]);
  });

  it("id детермінований з dedupeKey: той самий ключ — той самий UUID, різні ключі — різні", () => {
    const id = notificationId("booking-created:5eed0009-0000-4000-8000-000000000001");
    expect(id).toBe(notificationId("booking-created:5eed0009-0000-4000-8000-000000000001"));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(notificationId("booking-created:5eed0009-0000-4000-8000-000000000002")).not.toBe(id);
  });
});

describe("outbox уведомлень", () => {
  it("потік записує уведомлення в outbox у своїй транзакції; доставка позначає його рівно раз", async () => {
    const r = await createBooking(ctxAt(t, NOW), clientId(30), bookingRequest("2026-08-03T07:00:00Z", "2026-08-04T07:00:00Z"));
    const later = new Date("2026-06-01T09:00:00Z");
    const pending = (await pendingOutbox(t.db, later, 1000)).filter((p) => p.bookingId === r.booking.id);
    expect(pending).toEqual([{ ...r.effects.notifications[0], requestId: "test" }]);
    expect(await deliverNotification(t.db, pending[0]!, later)).toBe(true);
    expect(await deliverNotification(t.db, pending[0]!, later)).toBe(false);
    expect((await pendingOutbox(t.db, later, 1000)).filter((p) => p.bookingId === r.booking.id)).toEqual([]);
  });
});

describe("повтор після початку броні", () => {
  it("той самий ключ після часу початку повертає ту саму бронь, а не booking-in-past", async () => {
    const req = bookingRequest("2026-09-01T07:00:00Z", "2026-09-02T07:00:00Z");
    const first = await createBooking(ctxAt(t, NOW), clientId(31), req);
    const retry = await createBooking(ctxAt(t, "2026-09-01T07:05:00Z"), clientId(31), req);
    expect(retry).toMatchObject({ replayed: true, booking: { id: first.booking.id } });
    // Новий запит (інший ключ) на минулий час — як і раніше, помилка.
    await expect(createBooking(ctxAt(t, "2026-09-01T07:05:00Z"), clientId(31), { ...req, idempotencyKey: randomUUID() })).rejects.toMatchObject({ slug: "booking-in-past" });
  });
});

describe("регресія: одночасні броні на кілька вільних одиниць", () => {
  it("12 запитів на 8 вільних одиниць — рівно 8 броней на різних одиницях, решта — відмова з переліком нестачі", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 20, paddles: 0 });
      // 8 весел: більше, ніж спроб повтору в одному запиті.
      await tt.db.insert(schema.units).values(Array.from({ length: 8 }, (_, i) => ({
        id: randomUUID(), modelId: IDS.paddle, locationId: IDS.loc, inventoryNumber: `P-${String(i + 1).padStart(3, "0")}`,
      })));
      const req = () => bookingRequest("2026-06-10T07:00:00Z", "2026-06-11T07:00:00Z", { kind: "model", modelId: IDS.paddle });
      const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => createBooking(ctxAt(tt, NOW), clientId(i + 1), req())));
      const ok = results.filter((r) => r.status === "fulfilled").map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof createBooking>>>).value);
      const refused = results.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason);
      expect(ok).toHaveLength(8);
      expect(new Set(ok.map((r) => r.booking.items[0]!.unitId)).size).toBe(8);
      expect(refused).toHaveLength(4);
      for (const e of refused) expect(e).toMatchObject({ slug: "unit-unavailable", missing: [{ modelId: IDS.paddle, required: 1, available: 0 }] });
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("регресія: паралельний повтор броні з тим самим ключем на останню одиницю", () => {
  it("усі запити повертають ту саму бронь, жоден — unit-unavailable", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { kayaks: 1, clients: 2 });
      const req = bookingRequest("2026-06-10T07:00:00Z", "2026-06-11T07:00:00Z");
      const results = await Promise.all(Array.from({ length: 6 }, () => createBooking(ctxAt(tt, NOW), clientId(1), req)));
      expect(new Set(results.map((r) => r.booking.id)).size).toBe(1);
      expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});
