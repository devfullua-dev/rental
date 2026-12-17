// Читання на справжньому PostgreSQL.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildCatalog, confirmBooking, createBooking, createSession, deleteSession, deliverNotification, findSessionUser, issueBooking, listUsers,
  loadAvailability, loadCatalogBase, receiveBooking, loadDeskToday, loadModelDetail, loadMyBookings, loadNotifications, loadQuote, loadSchedule,
} from "../src/index.ts";
import { type TestDb, startPostgres } from "./containers.ts";
import { IDS, bookingRequest, clientId, ctxAt, seedFixture } from "./fixture.ts";

let t: TestDb;
const NOW = "2026-06-01T08:00:00Z";
let bookingId: string;

beforeAll(async () => {
  t = await startPostgres();
  await seedFixture(t, { kayaks: 2, clients: 3 });
  // Бронь у Києві 10.06 10:00 — 11.06 10:00 (місцевий час).
  bookingId = (await createBooking(ctxAt(t, NOW), clientId(1), bookingRequest("2026-06-10T07:00:00Z", "2026-06-11T07:00:00Z"))).booking.id;
}, 240_000);
afterAll(async () => t?.stop());

describe("каталог", () => {
  it("без дат — ціна «від» і без доступності; з датами — вільні одиниці на весь інтервал", async () => {
    const base = await loadCatalogBase(t.db);
    const noDates = await buildCatalog(t.db, base, {});
    expect(noDates.items.find((i) => i.modelId === IDS.kayak)).toMatchObject({ priceFrom: { amountMinor: 60_000, currency: "UAH" }, freeUnits: null, totalUnits: 2 });
    const busy = await buildCatalog(t.db, base, { from: "2026-06-10", to: "2026-06-10" });
    expect(busy.items.find((i) => i.modelId === IDS.kayak)!.freeUnits).toBe(1);
    const free = await buildCatalog(t.db, base, { from: "2026-06-12", to: "2026-06-13", category: "boats" });
    expect(free.items.map((i) => [i.name, i.freeUnits])).toEqual([["Байдарка", 2], ["Весло", 2]]);
    expect(base.kits[0]).toMatchObject({ name: "Байдарка на двох", discountPercent: 10, parts: expect.arrayContaining([{ modelId: IDS.paddle, modelName: "Весло", quantity: 2 }]) });
  });
  it("фільтр пункту", async () => {
    const r = await buildCatalog(t.db, await loadCatalogBase(t.db), { locationId: IDS.kayak });
    expect(r.items).toEqual([]);
  });
});

describe("модель", () => {
  it("опис і тариф по пунктах; невідома — not-found", async () => {
    expect(await loadModelDetail(t.db, IDS.kayak)).toMatchObject({ name: "Байдарка", offers: [{ location: { timeZone: "Europe/Kyiv" }, tariff: { day1: 80_000 }, totalUnits: 2 }] });
    await expect(loadModelDetail(t.db, IDS.staff)).rejects.toMatchObject({ slug: "not-found" });
  });
  it("календар на 60 днів у поясі пункту", async () => {
    const a = await loadAvailability(t.db, IDS.kayak, IDS.loc, "2026-06-09");
    expect(a.days).toHaveLength(60);
    expect(a.days.slice(0, 4).map((d) => d.freeUnits)).toEqual([2, 1, 1, 2]);
  });
  it("розрахунок ціни комплекту", async () => {
    const q = await loadQuote(t.db, { locationId: IDS.loc, target: { kind: "kit", kitId: IDS.kit }, interval: { startsAt: "2026-06-10T07:00:00Z", endsAt: "2026-06-11T07:00:00Z" } });
    expect(q).toMatchObject({ dayCount: 1, discountPercent: 10, totalMinor: Math.round((80_000 + 2 * 10_000) * 0.9) });
  });
});

describe("акаунт", () => {
  it("сесія за хешем токена, з терміном дії", async () => {
    const hash = createHash("sha256").update("token").digest("hex");
    await createSession(t.db, hash, clientId(1), new Date(NOW), new Date("2026-06-02T08:00:00Z"));
    expect((await findSessionUser(t.db, hash, new Date(NOW)))!.id).toBe(clientId(1));
    expect(await findSessionUser(t.db, hash, new Date("2026-06-02T08:00:00Z"))).toBeNull();
    await deleteSession(t.db, hash);
    expect(await findSessionUser(t.db, hash, new Date(NOW))).toBeNull();
    expect((await listUsers(t.db))[0]!.role).toBe("client");
  });
  it("мої броні та уведомлення", async () => {
    expect((await loadMyBookings(t.db, clientId(1), new Date(NOW))).bookings.map((b) => b.id)).toEqual([bookingId]);
    expect((await loadMyBookings(t.db, clientId(2), new Date(NOW))).bookings).toEqual([]);
    await deliverNotification(t.db, { dedupeKey: "q:1", userId: clientId(1), kind: "booking-returned", bookingId, offerId: null, money: { amountMinor: 5, currency: "UAH" }, requestId: "r" }, new Date(NOW));
    expect(await loadNotifications(t.db, clientId(1))).toEqual([expect.objectContaining({ kind: "booking-returned", money: { amountMinor: 5, currency: "UAH" }, createdAtLocal: "2026-06-01T11:00", timeZone: "Europe/Kyiv" })]);
    expect((await loadMyBookings(t.db, clientId(1), new Date(NOW))).bookings[0]!.local).toEqual({ startsAt: "2026-06-10T10:00", endsAt: "2026-06-11T10:00", timeZone: "Europe/Kyiv" });
  });
});

describe("пункт", () => {
  it("видачі й повернення на сьогодні за поясом пункту; розклад одиниць", async () => {
    await confirmBooking(ctxAt(t, NOW), clientId(1), bookingId);
    const today = await loadDeskToday(t.db, IDS.loc, new Date("2026-06-10T06:00:00Z"));
    expect(today).toMatchObject({ date: "2026-06-10", timeZone: "Europe/Kyiv" });
    expect(today.issues.map((b) => b.id)).toEqual([bookingId]);
    await issueBooking(ctxAt(t, "2026-06-10T07:00:00Z"), { id: IDS.staff, locationId: IDS.loc }, bookingId);
    const dayAfter = await loadDeskToday(t.db, IDS.loc, new Date("2026-06-11T06:00:00Z"));
    expect(dayAfter.returns.map((b) => b.id)).toEqual([bookingId]);
    expect(dayAfter.fineable.map((b) => b.id)).toEqual([bookingId]);
    // Регресія: щойно прийняту бронь ще можна оштрафувати (сьогодні), а наступного дня — ні.
    await receiveBooking(ctxAt(t, "2026-06-11T07:00:00Z"), { id: IDS.staff, locationId: IDS.loc }, bookingId);
    const afterReturn = await loadDeskToday(t.db, IDS.loc, new Date("2026-06-11T08:00:00Z"));
    expect(afterReturn.returns).toEqual([]);
    expect(afterReturn.fineable.map((b) => b.id)).toEqual([bookingId]);
    expect((await loadDeskToday(t.db, IDS.loc, new Date("2026-06-12T08:00:00Z"))).fineable).toEqual([]);
    const schedule = await loadSchedule(t.db, IDS.loc, "2026-06-09", 3);
    const k1 = schedule.units.find((u) => u.inventoryNumber === "K-001")!;
    expect(k1.slots).toEqual([expect.objectContaining({ bookingId, status: "returned", blockedUntil: "2026-06-11T10:00:00.000Z" })]);
  });
});
