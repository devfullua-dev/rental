// Сід: детермінований, проходить реальні потоки, покриває всі статуси.
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Db, runSeed, schema } from "../src/index.ts";
import { type TestDb, startPostgres } from "./containers.ts";

const ANCHOR = new Date("2026-06-15T10:00:00Z");
let a: TestDb;
let b: TestDb;

const dump = async (db: Db) => ({
  bookings: await db.select().from(schema.bookings).orderBy(asc(schema.bookings.id)),
  // Повні рядки разом з id: випадковий id теж робив би дані різними між запусками (регресія для notifications).
  holds: await db.select().from(schema.unitHolds).orderBy(asc(schema.unitHolds.id)),
  penalties: await db.select().from(schema.penalties).orderBy(asc(schema.penalties.id)),
  notifications: await db.select().from(schema.notifications).orderBy(asc(schema.notifications.id)),
});

beforeAll(async () => {
  [a, b] = await Promise.all([startPostgres(), startPostgres()]);
}, 240_000);
afterAll(async () => Promise.all([a?.stop(), b?.stop()]));

describe("сід", () => {
  it("довідкові дані за ТЗ і ~200 броней у всіх статусах", async () => {
    const report = await runSeed(a.db, ANCHOR, "if-empty");
    expect(report!.bookings).toBeGreaterThanOrEqual(180);
    expect(report!.bookings).toBeLessThanOrEqual(230);
    expect(Object.keys(report!.byStatus).sort()).toEqual(["cancelled", "confirmed", "created", "issued", "no-show", "returned"].sort());
    expect(await a.db.select().from(schema.locations)).toHaveLength(2);
    expect(await a.db.select().from(schema.models)).toHaveLength(12);
    expect((await a.db.select().from(schema.units)).length).toBeGreaterThanOrEqual(55);
    expect(await a.db.select().from(schema.kits)).toHaveLength(3);
    expect(await a.db.select().from(schema.users)).toHaveLength(5);
    expect((await a.db.select().from(schema.penalties)).some((p) => p.kind === "late-return")).toBe(true);
    expect((await a.db.select().from(schema.units)).filter((u) => u.inRepairSince)).toHaveLength(1);
  }, 240_000);

  it("при кожному запуску ті самі дані", async () => {
    await runSeed(b.db, ANCHOR, "if-empty");
    expect(await dump(b.db)).toEqual(await dump(a.db));
    await runSeed(b.db, ANCHOR, "reset");
    expect(await dump(b.db)).toEqual(await dump(a.db));
  }, 240_000);

  it("регресія: reset видаляє й outbox — недоставлені записи не переживають скидання", async () => {
    const stale = { dedupeKey: "test:stale-outbox", payload: { userId: "00000000-0000-4000-8000-000000000000", kind: "booking-created" as const, bookingId: null, offerId: null, money: null }, requestId: "test", createdAt: ANCHOR };
    await b.db.insert(schema.notificationOutbox).values(stale);
    await runSeed(b.db, ANCHOR, "reset");
    expect((await b.db.select().from(schema.notificationOutbox)).map((r) => r.dedupeKey)).not.toContain(stale.dedupeKey);
  }, 240_000);

  it("if-empty не чіпає наявні дані", async () => {
    expect(await runSeed(a.db, new Date("2026-07-01T00:00:00Z"), "if-empty")).toBeNull();
    expect(await runSeed(a.db, ANCHOR, "skip")).toBeNull();
  });
});
