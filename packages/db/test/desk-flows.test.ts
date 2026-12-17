// Потоки пункту на справжньому PostgreSQL: ремонт, пізнє повернення, штрафи.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FlowError, confirmBooking, createBooking, fineBooking, handleOverdue, issueBooking, receiveBooking, schema, sendToRepair } from "../src/index.ts";
import { type TestDb, startPostgres } from "./containers.ts";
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
