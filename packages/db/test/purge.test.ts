// Регресія: прострочені сесії й доставлений outbox не видалялись ніколи — таблиці лише росли.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OUTBOX_RETENTION_DAYS, purgeStale, retryDelayMs, schema } from "../src/index.ts";
import { type TestDb, startPostgres } from "./containers.ts";
import { clientId, seedFixture } from "./fixture.ts";

let t: TestDb;
const NOW = new Date("2026-06-15T10:00:00Z");
const DAY = 24 * 60 * 60 * 1_000;

beforeAll(async () => {
  t = await startPostgres();
  await seedFixture(t, { clients: 1 });
}, 240_000);
afterAll(async () => t?.stop());

describe("чищення", () => {
  it("видаляє лише прострочені сесії й outbox, доставлений давніше за тиждень; повтор — нічого", async () => {
    await t.db.insert(schema.sessions).values([
      { tokenHash: "expired", userId: clientId(1), createdAt: new Date(NOW.getTime() - 2 * DAY), expiresAt: new Date(NOW.getTime() - 1) },
      { tokenHash: "live", userId: clientId(1), createdAt: NOW, expiresAt: new Date(NOW.getTime() + DAY) },
    ]);
    const payload = { userId: clientId(1), kind: "booking-created" as const, bookingId: null, offerId: null, money: null };
    const old = new Date(NOW.getTime() - (OUTBOX_RETENTION_DAYS + 1) * DAY);
    await t.db.insert(schema.notificationOutbox).values([
      { dedupeKey: "old-delivered", payload, requestId: "r", createdAt: old, deliveredAt: old },
      { dedupeKey: "fresh-delivered", payload, requestId: "r", createdAt: NOW, deliveredAt: NOW },
      { dedupeKey: "old-pending", payload, requestId: "r", createdAt: old, deliveredAt: null },
    ]);
    expect(await purgeStale(t.db, NOW, 100)).toEqual({ sessions: 1, outbox: 1 });
    expect((await t.db.select().from(schema.sessions)).map((s) => s.tokenHash)).toEqual(["live"]);
    expect((await t.db.select().from(schema.notificationOutbox)).map((o) => o.dedupeKey).sort()).toEqual(["fresh-delivered", "old-pending"]);
    expect(await purgeStale(t.db, NOW, 100)).toEqual({ sessions: 0, outbox: 0 });
  });
});

describe("пауза між повторами транзакції", () => {
  it("росте з номером спроби, має випадковий зсув і обмежена 200 мс", () => {
    expect([1, 2, 3].map((a) => retryDelayMs(a, () => 0))).toEqual([5, 10, 20]);
    expect([1, 2, 3].map((a) => retryDelayMs(a, () => 1))).toEqual([10, 20, 40]);
    expect(retryDelayMs(20, () => 1)).toBe(200);
  });
});
