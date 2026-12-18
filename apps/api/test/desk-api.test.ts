// Сценарії пункту й листа очікування через HTTP на справжніх PostgreSQL і Redis.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type Harness, client, dumpServerErrorsOnFailure, startHarness } from "./harness.ts";

let h: Harness;
const OLENA = "5eed0004-0000-4000-8000-000000000001";
const MARIA = "5eed0004-0000-4000-8000-000000000003";
const KYIV_STAFF = "5eed0004-0000-4000-8000-000000000004";
const WARSAW_STAFF = "5eed0004-0000-4000-8000-000000000005";
const KYIV = "5eed0001-0000-4000-8000-000000000001";
const KAYAK_KIT = "5eed0003-0000-4000-8000-000000000001";
const CANOE = "5eed0002-0000-4000-8000-000000000004";
const contact = { name: "Олена", phone: "+380671234567", email: "olena@example.com" };

beforeAll(async () => {
  h = await startHarness();
}, 240_000);
afterAll(async () => h?.stop());
afterEach((ctx) => dumpServerErrorsOnFailure(ctx, h));

describe("комплект: бронь → видача → пізній прийом", () => {
  it("штраф за пізнє повернення, застава мінус штрафи", async () => {
    const olena = client(h);
    await olena.login(OLENA);
    // Пн 03.08 10:00 — Ср 05.08 10:00 за Києвом.
    const interval = { startsAt: "2026-08-03T10:00", endsAt: "2026-08-05T10:00" };
    const quote = await olena.post("/quotes", { locationId: KYIV, target: { kind: "kit", kitId: KAYAK_KIT }, interval });
    expect(quote.body).toMatchObject({ dayCount: 2, tier: "days2to6", discountPercent: 10 });
    const created = await olena.post("/bookings", { idempotencyKey: randomUUID(), locationId: KYIV, target: { kind: "kit", kitId: KAYAK_KIT }, interval, contact });
    expect(created.status).toBe(201);
    const id = created.body!.booking.id as string;
    expect(created.body!.booking.items).toHaveLength(5);
    expect((await olena.post("/bookings/confirm", { bookingId: id })).body!.booking.status).toBe("confirmed");
    expect((await olena.get(`/bookings/${id}/cancellation-quote`)).body).toMatchObject({ free: true, retainedMinor: 0 });

    const warsaw = client(h);
    await warsaw.login(WARSAW_STAFF);
    expect((await warsaw.post("/desk/issue", { bookingId: id })).body).toMatchObject({ type: "/problems/forbidden" });

    // Сесія діє 24 години, тож входимо вже в «день видачі».
    h.clock.set("2026-08-03T07:05:00Z");
    const staff = client(h);
    await staff.login(KYIV_STAFF);
    expect((await staff.get("/desk/today")).body!.issues.map((b: { id: string }) => b.id)).toContain(id);
    expect((await staff.post("/desk/issue", { bookingId: id })).body!.booking.status).toBe("issued");
    await olena.login(OLENA);
    expect((await olena.post("/bookings/cancel", { bookingId: id })).body).toMatchObject({ type: "/problems/invalid-transition" });

    // Повернення о 12:30 замість 10:00: 3 початі години.
    h.clock.set("2026-08-05T09:30:00Z");
    await staff.login(KYIV_STAFF);
    const ret = await staff.post("/desk/return", { bookingId: id });
    const perHour = ret.body!.booking.quote.lateFeePerHourMinor as number;
    expect(ret.body!.booking.penalties).toEqual([expect.objectContaining({ kind: "late-return", amountMinor: 3 * perHour })]);
    expect(ret.body!.settlement).toMatchObject({ penaltiesMinor: 3 * perHour, refundMinor: ret.body!.settlement.heldMinor - 3 * perHour });
    const schedule = await staff.get("/desk/schedule?from=2026-08-03&days=3");
    expect(schedule.body!.units.length).toBeGreaterThan(20);
    expect((await staff.get("/desk/schedule?from=2026-08-03&days=99")).body).toMatchObject({ type: "/problems/validation-failed", fieldErrors: [{ path: "days", code: "too-big" }] });
  });
});

describe("лист очікування через HTTP", () => {
  it("запис у чергу; дубль — already-on-waitlist; мої броні показують запис", async () => {
    h.clock.set("2026-06-15T10:00:00Z");
    const maria = client(h);
    await maria.login(MARIA);
    const body = { idempotencyKey: randomUUID(), locationId: KYIV, target: { kind: "model", modelId: CANOE }, interval: { startsAt: "2026-08-20T10:00", endsAt: "2026-08-21T10:00" }, contact };
    expect((await maria.post("/waitlist", body)).status).toBe(201);
    expect((await maria.post("/waitlist", { ...body, idempotencyKey: randomUUID() })).body).toMatchObject({ type: "/problems/already-on-waitlist" });
    const mine = await maria.get("/me/bookings");
    expect(mine.body!.waitlist).toEqual([expect.objectContaining({ entry: expect.objectContaining({ status: "waiting" }), offer: null })]);
    expect((await maria.post("/waitlist/offers/accept", { offerId: randomUUID(), idempotencyKey: randomUUID() })).body).toMatchObject({ type: "/problems/not-found" });
    expect((await maria.get("/notifications")).status).toBe(200);
  });
});

describe("регресія: ремонт і кількість одиниць у каталозі", () => {
  it("«всього» не рахує одиницю в ремонті, і кеш api скидається одразу", async () => {
    h.clock.set("2026-06-15T10:00:00Z");
    const staff = client(h);
    await staff.login(KYIV_STAFF);
    const schedule = await staff.get("/desk/schedule?from=2026-06-15&days=1");
    const tent = (schedule.body!.units as { unitId: string; modelId: string; inventoryNumber: string }[]).find((u) => u.inventoryNumber === "KV-TENT2-01")!;
    const totalOf = async () => {
      const m = await client(h).get(`/models/${tent.modelId}`);
      return (m.body!.offers as { location: { id: string }; totalUnits: number }[]).find((o) => o.location.id === KYIV)!.totalUnits;
    };
    // Перший запит кладе модель у кеш Redis api.
    expect(await totalOf()).toBe(2);
    expect((await staff.post("/desk/repairs", { unitId: tent.unitId })).status).toBe(200);
    expect(await totalOf()).toBe(1);
  });
});

describe("регресія: бронь «під загрозою» без одиниць", () => {
  it("«Мої броні» й підтвердження відповідають 200, а не 500", async () => {
    h.clock.set("2026-06-15T10:00:00Z");
    const staff = client(h);
    await staff.login(KYIV_STAFF);
    const units = (await staff.get("/desk/schedule?from=2026-06-15&days=1")).body!.units as { unitId: string; modelId: string; inventoryNumber: string }[];
    // Намет чотиримісний — єдина одиниця в Києві: після ремонту бронь лишається без одиниці.
    const tent4 = units.find((u) => u.inventoryNumber === "KV-TENT4-01")!;
    expect(units.filter((u) => u.modelId === tent4.modelId)).toHaveLength(1);
    const olena = client(h);
    await olena.login(OLENA);
    const interval = { startsAt: "2026-09-10T10:00", endsAt: "2026-09-11T10:00" };
    const created = await olena.post("/bookings", { idempotencyKey: randomUUID(), locationId: KYIV, target: { kind: "model", modelId: tent4.modelId }, interval, contact });
    expect(created.status).toBe(201);
    const id = created.body!.booking.id as string;

    const repair = await staff.post("/desk/repairs", { unitId: tent4.unitId });
    expect(repair.body!.atRisk).toContain(id);

    const mine = await olena.get("/me/bookings");
    expect(mine.status).toBe(200);
    expect(mine.body!.bookings.find((b: { id: string }) => b.id === id)).toMatchObject({ atRisk: true, items: [] });
    const confirmed = await olena.post("/bookings/confirm", { bookingId: id });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body!.booking).toMatchObject({ status: "confirmed", atRisk: true, items: [] });
  });
});
