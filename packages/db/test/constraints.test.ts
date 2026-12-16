// Інтеграційні тести інваріантів бази на справжньому PostgreSQL.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "../src/index.ts";
import { type TestDb, startPostgres } from "./containers.ts";

const LOC = "00000000-0000-4000-8000-000000000001";
const MODEL = "00000000-0000-4000-8000-000000000002";
const UNIT = "00000000-0000-4000-8000-000000000003";
const USER = "00000000-0000-4000-8000-000000000004";

let t: TestDb;
const at = (s: string) => new Date(s);

const errorCode = async (p: Promise<unknown>): Promise<string | null> => {
  try {
    await p;
    return null;
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code ?? "unknown";
  }
};

let seq = 0;
const bookingRow = (startsAt: Date, endsAt: Date) => {
  seq += 1;
  const id = `10000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  return {
    id, userId: USER, locationId: LOC, targetKind: "model" as const, modelId: MODEL, targetName: "Байдарка",
    status: "confirmed" as const, startsAt, endsAt, quote: {} as never, contactName: "Тест", contactPhone: "+380671234567",
    contactEmail: "t@example.com", idempotencyKey: id, requestHash: "h", requestId: "r", createdAt: startsAt, confirmBy: startsAt,
  };
};

const hold = (bookingId: string, startsAt: Date, blockedUntil: Date, active = true) => ({
  unitId: UNIT, modelId: MODEL, locationId: LOC, kind: "booking" as const, bookingId, startsAt, blockedUntil, active,
});

const book = async (start: string, until: string, active = true) => {
  const row = bookingRow(at(start), at(until));
  await t.db.insert(schema.bookings).values(row);
  return t.db.insert(schema.unitHolds).values(hold(row.id, at(start), at(until), active));
};

beforeAll(async () => {
  t = await startPostgres();
  await t.db.insert(schema.locations).values({ id: LOC, name: "Київ", timeZone: "Europe/Kyiv", currency: "UAH" });
  await t.db.insert(schema.models).values({ id: MODEL, name: "Байдарка", category: "boats", description: "" });
  await t.db.insert(schema.units).values({ id: UNIT, modelId: MODEL, locationId: LOC, inventoryNumber: "K-001" });
  await t.db.insert(schema.users).values({ id: USER, name: "Клієнт", role: "client" });
}, 180_000);

afterAll(async () => t?.stop());

describe("подвійні броні неможливі на рівні бази", () => {
  it("перетин утримань однієї одиниці відхиляється (exclusion_violation)", async () => {
    expect(await book("2026-06-01T10:00:00Z", "2026-06-02T13:00:00Z")).toBeDefined();
    expect(await errorCode(book("2026-06-02T12:00:00Z", "2026-06-03T13:00:00Z"))).toBe("23P01");
  });
  it("суміжні інтервали [) не конфліктують", async () => {
    expect(await errorCode(book("2026-06-02T13:00:00Z", "2026-06-03T10:00:00Z"))).toBeNull();
  });
  it("неактивне утримання (відмінена бронь) місце не займає", async () => {
    expect(await errorCode(book("2026-06-10T10:00:00Z", "2026-06-11T10:00:00Z", false))).toBeNull();
    expect(await errorCode(book("2026-06-10T10:00:00Z", "2026-06-11T10:00:00Z"))).toBeNull();
  });
  it("50 паралельних вставок на той самий інтервал — успішна рівно одна", async () => {
    const rows = Array.from({ length: 50 }, () => bookingRow(at("2026-07-01T10:00:00Z"), at("2026-07-02T10:00:00Z")));
    await t.db.insert(schema.bookings).values(rows);
    const results = await Promise.all(
      rows.map((r) => errorCode(t.db.insert(schema.unitHolds).values(hold(r.id, r.startsAt, r.endsAt)))),
    );
    expect(results.filter((r) => r === null)).toHaveLength(1);
    expect(results.filter((r) => r === "23P01")).toHaveLength(49);
  });
  it("продовження утримання (пізнє повернення) на наступну бронь відхиляється", async () => {
    const { eq } = await import("drizzle-orm");
    const code = await errorCode(
      t.db.update(schema.unitHolds).set({ blockedUntil: at("2026-06-03T12:00:00Z") }).where(eq(schema.unitHolds.startsAt, at("2026-06-01T10:00:00Z"))),
    );
    expect(code).toBe("23P01");
  });
});

describe("CHECK-обмеження", () => {
  it("інтервал броні з кінцем до початку відхиляється", async () => {
    expect(await errorCode(t.db.insert(schema.bookings).values(bookingRow(at("2026-08-02T10:00:00Z"), at("2026-08-01T10:00:00Z"))))).toBe("23514");
  });
  it("бронь моделі без model_id відхиляється", async () => {
    expect(await errorCode(t.db.insert(schema.bookings).values({ ...bookingRow(at("2026-08-01T10:00:00Z"), at("2026-08-02T10:00:00Z")), modelId: null }))).toBe("23514");
  });
  it("повтор ключа ідемпотентності користувача відхиляється", async () => {
    const row = bookingRow(at("2026-09-01T10:00:00Z"), at("2026-09-02T10:00:00Z"));
    await t.db.insert(schema.bookings).values(row);
    const dup = { ...bookingRow(at("2026-09-01T10:00:00Z"), at("2026-09-02T10:00:00Z")), idempotencyKey: row.idempotencyKey };
    expect(await errorCode(t.db.insert(schema.bookings).values(dup))).toBe("23505");
  });
  it("тариф з дробовим коефіцієнтом неможливий: коефіцієнт поза 100..500 відхиляється", async () => {
    const tariff = { modelId: MODEL, locationId: LOC, currency: "UAH" as const, day1: 1, days2to6: 1, days7plus: 1, weekendPercent: 99, deposit: 0, lateFeePerHour: 0, maintenanceMinutes: 0 };
    expect(await errorCode(t.db.insert(schema.tariffs).values(tariff))).toBe("23514");
  });
});
