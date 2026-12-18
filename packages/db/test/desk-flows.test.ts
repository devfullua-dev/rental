// Потоки пункту на справжньому PostgreSQL: ремонт, пізнє повернення, штрафи.
import { Booking } from "@rental/contracts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FlowError, atRiskBookingsFor, loadMyBookings, withConflictRetry, cancelBooking, confirmBooking, restoreAtRisk, createBooking, fineBooking, handleOverdue, issueBooking, receiveBooking, schema, sendToRepair } from "../src/index.ts";
import { type TestDb, startPostgres } from "./containers.ts";
import { countDeadlocks, countLockWaiters } from "./lock-waiters.ts";
import { IDS, bookingRequest, clientId, ctxAt, seedFixture } from "./fixture.ts";

let t: TestDb;
const staff = { id: IDS.staff, locationId: IDS.loc };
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

describe("пункт", () => {
  it("відправлення в ремонт переназначає бронь, а без вільної одиниці — «під загрозою»", async () => {
    const r1 = await createBooking(ctxAt(t, NOW), clientId(20), bookingRequest("2026-07-01T07:00:00Z", "2026-07-02T07:00:00Z"));
    const r2 = await createBooking(ctxAt(t, NOW), clientId(21), bookingRequest("2026-07-05T07:00:00Z", "2026-07-06T07:00:00Z"));
    const r3 = await createBooking(ctxAt(t, NOW), clientId(22), bookingRequest("2026-07-05T07:00:00Z", "2026-07-06T07:00:00Z"));
    expect([r1, r2, r3].map((r) => r.booking.items[0]!.unitId)).toEqual([IDS.k1, IDS.k1, IDS.k2]);
    const repair = await sendToRepair(ctxAt(t, "2026-06-15T08:00:00Z"), staff, IDS.k1);
    expect(repair.reassigned).toEqual([{ bookingId: r1.booking.id, fromUnitId: IDS.k1, toUnitId: IDS.k2 }]);
    expect(repair.atRisk).toEqual([r2.booking.id]);
    expect(repair.effects.notifications.map((n) => n.kind).sort()).toEqual(["booking-at-risk", "booking-reassigned"]);
    expect(await slug(sendToRepair(ctxAt(t, "2026-06-15T09:00:00Z"), staff, IDS.k1))).toBe("unit-in-repair");
    expect(await slug(sendToRepair(ctxAt(t, "2026-06-15T09:00:00Z"), { ...staff, locationId: IDS.kayak }, IDS.k2))).toBe("forbidden");
  });
});

describe("пізнє повернення зі штрафом і підміною", () => {
  it("штраф, застава мінус штрафи, наступна бронь переходить на іншу одиницю", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 3 });
      const late = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-06-02T07:00:00Z", "2026-06-03T07:00:00Z"));
      await confirmBooking(ctxAt(tt, NOW), clientId(1), late.booking.id);
      // Наступна бронь тієї ж одиниці починається через 4 години після кінця.
      const next = await createBooking(ctxAt(tt, NOW), clientId(2), bookingRequest("2026-06-03T11:00:00Z", "2026-06-04T07:00:00Z"));
      expect(next.booking.items[0]!.unitId).toBe(IDS.k1);
      await issueBooking(ctxAt(tt, "2026-06-02T07:05:00Z"), staff, late.booking.id);
      await fineBooking(ctxAt(tt, "2026-06-03T10:20:00Z"), staff, { idempotencyKey: IDS.kit, bookingId: late.booking.id, kind: "cleaning", amountMinor: 10_000 });
      // Повернення о 10:30: 4 початі години × 50.00; одиниця зайнята до 13:30 — зачіпає наступну бронь.
      const ret = await receiveBooking(ctxAt(tt, "2026-06-03T10:30:00Z"), staff, late.booking.id);
      expect(ret.booking.penalties.map((p) => [p.kind, p.amountMinor])).toEqual([["cleaning", 10_000], ["late-return", 20_000]]);
      expect(ret.settlement).toEqual({ currency: "UAH", heldMinor: 300_000, penaltiesMinor: 30_000, refundMinor: 270_000, outstandingMinor: 0 });
      const moved = (await tt.db.select().from(schema.unitHolds)).find((h) => h.bookingId === next.booking.id);
      expect(moved).toMatchObject({ unitId: IDS.k2, active: true });
      expect(ret.effects.notifications.map((n) => n.kind)).toEqual(["booking-reassigned", "booking-returned"]);
      expect((await receiveBooking(ctxAt(tt, "2026-06-03T11:00:00Z"), staff, late.booking.id)).settlement.penaltiesMinor).toBe(30_000);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("регресія: комплект з кількома одиницями однієї моделі", () => {
  it("ремонт однієї з двох одиниць комплекту переносить її на вільну, а не на сусідню одиницю тієї ж броні", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 2, paddles: 3 });
      const kit = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-06-02T07:00:00Z", "2026-06-03T07:00:00Z", { kind: "kit", kitId: IDS.kit }));
      expect(kit.booking.items.filter((i) => i.modelId === IDS.paddle).map((i) => i.unitId)).toEqual([IDS.p1, IDS.p2]);
      const repair = await sendToRepair(ctxAt(tt, NOW), staff, IDS.p1);
      expect(repair).toMatchObject({ reassigned: [{ bookingId: kit.booking.id, fromUnitId: IDS.p1, toUnitId: IDS.p3 }], atRisk: [] });
      const again = await sendToRepair(ctxAt(tt, NOW), staff, IDS.p3);
      // Вільних весел більше немає — бронь «під загрозою», утримання на p2 лишається.
      expect(again.atRisk).toEqual([kit.booking.id]);
      const holds = (await tt.db.select().from(schema.unitHolds)).filter((h) => h.active && h.modelId === IDS.paddle);
      expect(holds.map((h) => h.unitId)).toEqual([IDS.p2]);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("прострочення, що триває (воркер)", () => {
  it("одразу підміняє одиницю наступної броні; повтор не зсуває обслуговування; прийом рахує від тарифу", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 3 });
      const late = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-06-02T07:00:00Z", "2026-06-03T07:00:00Z"));
      await confirmBooking(ctxAt(tt, NOW), clientId(1), late.booking.id);
      const next = await createBooking(ctxAt(tt, NOW), clientId(2), bookingRequest("2026-06-03T12:00:00Z", "2026-06-04T07:00:00Z"));
      await issueBooking(ctxAt(tt, "2026-06-02T07:05:00Z"), staff, late.booking.id);
      expect((await handleOverdue(ctxAt(tt, "2026-06-03T07:00:00Z"), late.booking.id)).notifications).toEqual([]);
      // 09:30 + 3 год обслуговування = 12:30 > 12:00 — наступна бронь переходить на K-002.
      const e1 = await handleOverdue(ctxAt(tt, "2026-06-03T09:30:00Z"), late.booking.id);
      expect(e1.notifications.map((n) => n.kind)).toEqual(["booking-reassigned"]);
      const e2 = await handleOverdue(ctxAt(tt, "2026-06-03T09:35:00Z"), late.booking.id);
      expect(e2.notifications).toEqual([]);
      const holdOf = async (id: string) => (await tt.db.select().from(schema.unitHolds)).find((h) => h.bookingId === id)!;
      expect((await holdOf(late.booking.id)).blockedUntil).toEqual(new Date("2026-06-03T12:35:00Z"));
      expect((await holdOf(next.booking.id)).unitId).toBe(IDS.k2);
      await receiveBooking(ctxAt(tt, "2026-06-03T10:00:00Z"), staff, late.booking.id);
      // Регресія: обслуговування береться з тарифу (3 год), а не з уже зсунутої межі.
      expect((await holdOf(late.booking.id)).blockedUntil).toEqual(new Date("2026-06-03T13:00:00Z"));
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("регресія: ремонт паралельно з бронюванням", () => {
  it("бронь, що стартувала під час незафіксованого ремонту, чекає на нього й не сідає на одиницю в ремонті", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 1, kayaks: 1 });
      let booking: Promise<string> | undefined;
      // Ремонт відкритий вручну, як усередині sendToRepair: рядок одиниці заблоковано, ремонт ще не зафіксовано.
      await tt.db.transaction(async (tx) => {
        await tx.select().from(schema.units).where(eq(schema.units.id, IDS.k1)).for("update");
        await tx.update(schema.units).set({ inRepairSince: new Date(NOW) }).where(eq(schema.units.id, IDS.k1));
        booking = createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-07-01T07:00:00Z", "2026-07-01T09:00:00Z"))
          .then(() => "created", (err: unknown) => (err instanceof FlowError ? err.slug : "error"));
        // Подія, а не таймаут: або бронь уже завершилась (баг), або її транзакція чекає на блокування одиниці.
        const settled = booking.then(() => true);
        while (!(await Promise.race([settled, Promise.resolve(false)])) && (await countLockWaiters(tt.db)) === 0) { /* чекаємо */ }
      });
      expect(await booking).toBe("unit-unavailable");
      const onRepaired = (await tt.db.select().from(schema.unitHolds)).filter((h) => h.active && h.unitId === IDS.k1);
      expect(onRepaired).toEqual([]);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("регресія: бронь «під загрозою» через пізнє повернення", () => {
  it("наступна бронь без вільної одиниці лишається без одиниць і відповідає контракту Booking", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 3, kayaks: 1 });
      const late = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-06-02T07:00:00Z", "2026-06-03T07:00:00Z"));
      await confirmBooking(ctxAt(tt, NOW), clientId(1), late.booking.id);
      await issueBooking(ctxAt(tt, "2026-06-02T07:05:00Z"), staff, late.booking.id);
      // Бронь створено за пів години до прострочення: її ще можна підтвердити після переходу «під загрозу».
      const next = await createBooking(ctxAt(tt, "2026-06-03T09:00:00Z"), clientId(2), bookingRequest("2026-06-03T12:00:00Z", "2026-06-04T07:00:00Z"));
      // Єдина байдарка не встигає на обслуговування до 12:00, а підмінити нічим.
      const effects = await handleOverdue(ctxAt(tt, "2026-06-03T09:30:00Z"), late.booking.id);
      expect(effects.notifications.map((n) => n.kind)).toEqual(["booking-at-risk"]);
      const mine = await loadMyBookings(tt.db, clientId(2), new Date("2026-06-03T09:30:00Z"));
      const dto = mine.bookings.find((b) => b.id === next.booking.id)!;
      expect(dto).toMatchObject({ atRisk: true, items: [] });
      // Раніше контракт вимагав хоча б одну одиницю, і api відповідав 500.
      expect(Booking.safeParse(dto).success).toBe(true);
      const confirmed = await confirmBooking(ctxAt(tt, "2026-06-03T09:31:00Z"), clientId(2), next.booking.id);
      expect(Booking.safeParse(confirmed.booking).success).toBe(true);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("видача ставить перевірку запізнення на кінець броні", () => {
  it("задача booking.handle-overdue одразу після кінця", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 1 });
      const b = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-06-02T07:00:00Z", "2026-06-03T07:00:00Z"));
      await confirmBooking(ctxAt(tt, NOW), clientId(1), b.booking.id);
      const issued = await issueBooking(ctxAt(tt, "2026-06-02T07:05:00Z"), staff, b.booking.id);
      expect(issued.effects.jobs).toEqual([
        { name: "booking.handle-overdue", key: b.booking.id, data: { bookingId: b.booking.id }, runAt: new Date("2026-06-03T07:00:01Z") },
      ]);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("регресія: вихід зі стану «під загрозою»", () => {
  it("коли одиниця звільняється, бронь знову отримує її, знімає прапорець і сповіщає клієнта; повтор — no-op", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 3 });
      const a = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-07-05T07:00:00Z", "2026-07-06T07:00:00Z"));
      const b = await createBooking(ctxAt(tt, NOW), clientId(2), bookingRequest("2026-07-05T07:00:00Z", "2026-07-06T07:00:00Z"));
      const repair = await sendToRepair(ctxAt(tt, NOW), staff, IDS.k1);
      expect(repair.atRisk).toEqual([a.booking.id]);
      expect(repair.effects.released).toEqual([{ locationId: IDS.loc, modelId: IDS.kayak }]);
      // Поки вільної одиниці немає — нічого не змінюється.
      expect((await restoreAtRisk(ctxAt(tt, NOW), a.booking.id)).notifications).toEqual([]);
      await cancelBooking(ctxAt(tt, NOW), clientId(2), b.booking.id);
      expect((await atRiskBookingsFor(tt.db, IDS.loc, IDS.kayak, new Date(NOW))).map((r) => r.id)).toEqual([a.booking.id]);
      const restored = await restoreAtRisk(ctxAt(tt, NOW), a.booking.id);
      expect(restored.notifications.map((n) => n.kind)).toEqual(["booking-reassigned"]);
      expect((await restoreAtRisk(ctxAt(tt, NOW), a.booking.id)).notifications).toEqual([]);
      const [row] = await tt.db.select().from(schema.bookings).where(eq(schema.bookings.id, a.booking.id));
      expect(row!.atRisk).toBe(false);
      const holds = (await tt.db.select().from(schema.unitHolds)).filter((h) => h.active && h.bookingId === a.booking.id);
      expect(holds.map((h) => h.unitId)).toEqual([IDS.k2]);
      // Тепер бронь можна видати.
      await confirmBooking(ctxAt(tt, NOW), clientId(1), a.booking.id);
      expect((await issueBooking(ctxAt(tt, "2026-07-05T07:05:00Z"), staff, a.booking.id)).booking.status).toBe("issued");
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("регресія: видача заздалегідь і прийом до початку", () => {
  it("видача раніше ніж за добу — issue-too-early; прийом до початку знімає утримання без 500", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 1 });
      const b = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-06-10T07:00:00Z", "2026-06-11T07:00:00Z"));
      await confirmBooking(ctxAt(tt, NOW), clientId(1), b.booking.id);
      expect(await slug(issueBooking(ctxAt(tt, "2026-06-09T06:59:00Z"), staff, b.booking.id))).toBe("issue-too-early");
      await issueBooking(ctxAt(tt, "2026-06-09T07:00:00Z"), staff, b.booking.id);
      // Клієнт передумав і повернув одразу: 07:30 + 3 год обслуговування < початку броні.
      const ret = await receiveBooking(ctxAt(tt, "2026-06-09T07:30:00Z"), staff, b.booking.id);
      expect(ret.booking.status).toBe("returned");
      expect((await tt.db.select().from(schema.unitHolds)).filter((h) => h.active)).toEqual([]);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("регресія: вичерпані повтори конфлікту — помилка з каталогу, а не 500", () => {
  const pgError = (code: string) => Object.assign(new Error("pg"), { cause: { code } });
  it.each([["23P01", "unit-unavailable"], ["40001", "service-unavailable"], ["40P01", "service-unavailable"]])("%s → %s", async (code, expected) => {
    let calls = 0;
    const err = await withConflictRetry(3, async () => {
      calls += 1;
      throw pgError(code);
    }).catch((e: unknown) => e);
    expect(calls).toBe(3);
    expect(err).toBeInstanceOf(FlowError);
    expect((err as FlowError).slug).toBe(expected);
  });
});

describe("регресія: штрафи й ключі сповіщень", () => {
  it("два одночасні штрафи з тим самим ключем — один запис; інша сума з тим самим ключем — конфлікт", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 1 });
      const b = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-06-02T07:00:00Z", "2026-06-03T07:00:00Z"));
      await confirmBooking(ctxAt(tt, NOW), clientId(1), b.booking.id);
      await issueBooking(ctxAt(tt, "2026-06-02T07:05:00Z"), staff, b.booking.id);
      const fine = { idempotencyKey: IDS.kit, bookingId: b.booking.id, kind: "damage" as const, amountMinor: 5_000 };
      const results = await Promise.allSettled([1, 2, 3, 4, 5].map(() => fineBooking(ctxAt(tt, "2026-06-02T08:00:00Z"), staff, fine)));
      expect(results.every((r) => r.status === "fulfilled")).toBe(true);
      expect(await tt.db.select().from(schema.penalties)).toHaveLength(1);
      expect(await slug(fineBooking(ctxAt(tt, "2026-06-02T08:01:00Z"), staff, { ...fine, amountMinor: 6_000 }))).toBe("idempotency-conflict");
    } finally {
      await tt.stop();
    }
  }, 240_000);

  it("ключ сповіщення про переназначення — конкретний перенос: звідки, куди й коли", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 1 });
      const b = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-07-01T07:00:00Z", "2026-07-02T07:00:00Z"));
      const repair = await sendToRepair(ctxAt(tt, "2026-06-15T08:00:00Z"), staff, IDS.k1);
      const [hold] = (await tt.db.select().from(schema.unitHolds)).filter((h) => h.bookingId === b.booking.id);
      expect(repair.effects.notifications.map((n) => n.dedupeKey)).toEqual([`booking-reassigned:${hold!.id}:${IDS.k1}>${IDS.k2}:2026-06-15T08:00:00.000Z`]);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("регресія: бронь «під загрозою» вдруге", () => {
  it("бронь показує лише свою одиницю; повторне «під загрозою» — нове сповіщення", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 3 });
      const a = await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-07-05T07:00:00Z", "2026-07-06T07:00:00Z"));
      const b = await createBooking(ctxAt(tt, NOW), clientId(2), bookingRequest("2026-07-05T07:00:00Z", "2026-07-06T07:00:00Z"));
      const first = await sendToRepair(ctxAt(tt, "2026-06-02T08:00:00Z"), staff, IDS.k1);
      expect(first.atRisk).toEqual([a.booking.id]);
      const itemsOfA = async () => (await loadMyBookings(tt.db, clientId(1), new Date(NOW))).bookings.find((x) => x.id === a.booking.id)!;
      // «Під загрозою»: зламана одиниця — не одиниця броні.
      expect((await itemsOfA()).items).toEqual([]);
      await cancelBooking(ctxAt(tt, "2026-06-03T08:00:00Z"), clientId(2), b.booking.id);
      await restoreAtRisk(ctxAt(tt, "2026-06-03T08:00:00Z"), a.booking.id);
      expect((await itemsOfA()).items.map((i) => i.unitId)).toEqual([IDS.k2]);
      const second = await sendToRepair(ctxAt(tt, "2026-06-04T08:00:00Z"), staff, IDS.k2);
      expect(second.atRisk).toEqual([a.booking.id]);
      // Обидва сповіщення в outbox (раніше друге відкидалось тим самим ключем).
      const atRisk = (await tt.db.select().from(schema.notificationOutbox)).filter((n) => n.payload.bookingId === a.booking.id && n.payload.kind === "booking-at-risk");
      expect(atRisk).toHaveLength(2);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});

describe("регресія: ремонт і бронювання блокують одиниці в одному порядку", () => {
  it("транзакція тримає першу одиницю, ремонт другої чекає — без взаємоблокування й витрачених спроб", async () => {
    const tt = await startPostgres();
    try {
      await seedFixture(tt, { clients: 2 });
      // Броні на обох одиницях: ремонт k2 мусить переносити утримання, тож блокує й інші одиниці моделі.
      await createBooking(ctxAt(tt, NOW), clientId(1), bookingRequest("2026-07-01T07:00:00Z", "2026-07-02T07:00:00Z"));
      await createBooking(ctxAt(tt, NOW), clientId(2), bookingRequest("2026-07-01T07:00:00Z", "2026-07-02T07:00:00Z"));
      const deadlocksBefore = await countDeadlocks(tt.db);
      // IDS.k1 < IDS.k2: так блокує одиниці нова бронь (FOR UPDATE у порядку id).
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      let tookSecond = false;
      const booking = tt.db.transaction(async (tx) => {
        await tx.select().from(schema.units).where(eq(schema.units.id, IDS.k1)).for("update");
        await gate;
        await tx.select().from(schema.units).where(eq(schema.units.id, IDS.k2)).for("update");
        tookSecond = true;
      });
      const repair = sendToRepair(ctxAt(tt, NOW), staff, IDS.k2);
      const settled = repair.then(() => true, () => true);
      while (!(await Promise.race([settled, Promise.resolve(false)])) && (await countLockWaiters(tt.db)) === 0) { /* чекаємо, доки ремонт заблокується */ }
      // Ремонт чекає на k1, не тримаючи k2: транзакція бере k2 і завершується (раніше — 40P01).
      release();
      await booking;
      expect(tookSecond).toBe(true);
      expect((await repair).inRepairSince).toBe(new Date(NOW).toISOString());
      // Без взаємоблокування: раніше PostgreSQL обривав одну з транзакцій (40P01), і ремонт витрачав спробу.
      expect(await countDeadlocks(tt.db)).toBe(deadlocksBefore);
    } finally {
      await tt.stop();
    }
  }, 240_000);
});
