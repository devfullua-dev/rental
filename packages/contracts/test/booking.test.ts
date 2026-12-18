import { describe, expect, it } from "vitest";
import { Booking, CreateBookingRequest, FineRequest, ScheduleQuery, toFieldErrors } from "../src/index.ts";

const id = "6f1c1b7e-8a4b-4c39-9a51-3b7f2a9d1e01";
const valid = {
  idempotencyKey: "0b8f6a52-6c1e-4f0e-9a1d-2f3b4c5d6e7f",
  locationId: id,
  target: { kind: "kit", kitId: id },
  interval: { startsAt: "2026-05-01T10:00", endsAt: "2026-05-03T10:00" },
  contact: { name: " Олена ", phone: "+380 67 123-45-67", email: "olena@example.com" },
};

describe("CreateBookingRequest", () => {
  it("round-trip: розібране значення збігається з введеним (окрім обрізаних пробілів)", () => {
    const parsed = CreateBookingRequest.parse(valid);
    expect(parsed).toEqual({ ...valid, contact: { ...valid.contact, name: "Олена" } });
  });
  it("помилки контактів прив'язані до полів", () => {
    const r = CreateBookingRequest.safeParse({ ...valid, contact: { name: "  ", phone: "abc", email: "" } });
    expect(toFieldErrors(r.error!)).toEqual([
      { path: "contact.name", code: "required" },
      { path: "contact.phone", code: "invalid" },
      { path: "contact.email", code: "invalid" },
    ]);
  });
  it("без ключа ідемпотентності — помилка", () => {
    const { idempotencyKey: _omit, ...rest } = valid;
    expect(toFieldErrors(CreateBookingRequest.safeParse(rest).error!)).toEqual([{ path: "idempotencyKey", code: "required" }]);
  });
});

describe("FineRequest", () => {
  it("сума штрафу не більша за integer бази (регресія: 500 від PostgreSQL)", () => {
    const id = "6f1c1b7e-8a4b-4c39-9a51-3b7f2a9d1e01";
    expect(FineRequest.safeParse({ idempotencyKey: id, bookingId: id, kind: "damage", amountMinor: 2_147_483_647 }).success).toBe(true);
    const r = FineRequest.safeParse({ idempotencyKey: id, bookingId: id, kind: "damage", amountMinor: 2_147_483_648 });
    expect(toFieldErrors(r.error!)).toEqual([{ path: "amountMinor", code: "too-big" }]);
  });
  it("штраф за пізнє повернення рахує лише система", () => {
    expect(FineRequest.safeParse({ idempotencyKey: id, bookingId: id, kind: "late-return", amountMinor: 100 }).success).toBe(false);
  });
  it("нульовий штраф — помилка, а не «безкоштовно»", () => {
    expect(FineRequest.safeParse({ idempotencyKey: id, bookingId: id, kind: "damage", amountMinor: 0 }).success).toBe(false);
  });
});

describe("ScheduleQuery", () => {
  it("приймає days із рядка URL і обмежує діапазон", () => {
    expect(ScheduleQuery.parse({ from: "2026-05-01", days: "7" })).toEqual({ from: "2026-05-01", days: 7 });
    expect(ScheduleQuery.safeParse({ from: "2026-05-01", days: "" }).success).toBe(false);
    expect(ScheduleQuery.safeParse({ from: "2026-05-01", days: "15" }).success).toBe(false);
    expect(ScheduleQuery.safeParse({ from: "2026-05-01", days: "1.5" }).success).toBe(false);
  });
});

describe("Booking", () => {
  const unit = { modelId: id, unitId: id, inventoryNumber: "KV-TENT4-01" };
  const quote = {
    currency: "UAH", dayCount: 1, tier: "day1", discountPercent: 0, subtotalCentiMinor: 60_000, totalMinor: 600, depositMinor: 3_000, lateFeePerHourMinor: 60, lateFeeDayCapMinor: 600,
    lines: [{ modelId: id, modelName: "Намет", quantity: 1, days: [{ date: "2026-09-10", weekend: false, amountCentiMinor: 60_000 }], subtotalCentiMinor: 60_000, depositMinor: 3_000 }],
  };
  // Мінімальна валідна бронь: перевіряємо лише правило про одиниці.
  const booking = (atRisk: boolean, items: unknown[]) => ({
    id, status: "confirmed", atRisk, cancelReason: null, locationId: id, target: { kind: "model", modelId: id }, targetName: "Намет",
    interval: { startsAt: "2026-09-10T07:00:00.000Z", endsAt: "2026-09-11T07:00:00.000Z" },
    local: { startsAt: "2026-09-10T10:00", endsAt: "2026-09-11T10:00", timeZone: "Europe/Kyiv" },
    quote, items, contact: valid.contact, createdAt: "2026-06-15T10:00:00.000Z", confirmBy: "2026-06-15T12:00:00.000Z",
    issuedAt: null, returnedAt: null, retainedMinor: null, penalties: [], deposit: null,
  });
  const issues = (atRisk: boolean, items: unknown[]) => Booking.safeParse(booking(atRisk, items)).error?.issues.map((i) => i.path.join(".")) ?? [];
  it("регресія: бронь «під загрозою» без одиниць відповідає контракту (раніше — 500)", () => {
    expect(issues(true, [])).toEqual([]);
  });
  it("бронь не «під загрозою» без одиниць — помилка; з одиницею — валідна", () => {
    expect(issues(false, [])).toEqual(["items"]);
    expect(issues(false, [unit])).toEqual([]);
  });
});
