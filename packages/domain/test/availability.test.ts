import { describe, expect, it } from "vitest";
import { type Occupancy, type UnitInfo, allocate, blockedUntil, conflictsAfterLateReturn, countFree, dayAvailability, localCalendar, reassign } from "../src/index.ts";
import { KAYAK, PADDLE, VEST, d } from "./fixtures.ts";

const unit = (id: string, modelId: string, n: string, inRepairSince: Date | null = null): UnitInfo => ({ id, modelId, inventoryNumber: n, inRepairSince });
const units: UnitInfo[] = [
  unit("k1", KAYAK, "K-001"), unit("k2", KAYAK, "K-002"),
  unit("p1", PADDLE, "P-001"), unit("p2", PADDLE, "P-002"), unit("p3", PADDLE, "P-003"),
  unit("v1", VEST, "V-001"), unit("v2", VEST, "V-002"),
];
const occ = (unitId: string, bookingId: string, start: string, end: string, maintenance = 180): Occupancy => ({
  unitId, ownerKey: bookingId, start: d(start), blockedUntil: blockedUntil(d(end), maintenance),
});
const kit = [
  { modelId: KAYAK, quantity: 1, maintenanceMinutes: 180 },
  { modelId: PADDLE, quantity: 2, maintenanceMinutes: 30 },
  { modelId: VEST, quantity: 2, maintenanceMinutes: 30 },
];
const S = "2026-05-10T10:00:00Z";
const E = "2026-05-11T10:00:00Z";

describe("підбір одиниці", () => {
  it("модель: перша вільна за інвентарним номером", () => {
    expect(allocate({ parts: [kit[0]!], units, occupancy: [occ("k1", "b0", S, E)], start: d(S), end: d(E) }))
      .toEqual({ ok: true, assignments: [{ modelId: KAYAK, unitId: "k2" }] });
  });
  it("час обслуговування: одиниця недоступна ще 3 години після повернення", () => {
    const busy = [occ("k1", "b0", "2026-05-09T10:00:00Z", "2026-05-10T08:00:00Z"), occ("k2", "b1", "2026-05-09T10:00:00Z", "2026-05-10T07:00:00Z")];
    // k1 звільняється о 11:00 — запізно; k2 — о 10:00, рівно вчасно.
    expect(allocate({ parts: [kit[0]!], units, occupancy: busy, start: d(S), end: d(E) }))
      .toEqual({ ok: true, assignments: [{ modelId: KAYAK, unitId: "k2" }] });
  });
  it("власне обслуговування нової броні не може налізти на наступну бронь", () => {
    const next = [occ("k1", "b0", "2026-05-11T12:00:00Z", "2026-05-12T10:00:00Z"), occ("k2", "b1", "2026-05-11T13:00:00Z", "2026-05-12T10:00:00Z")];
    expect(allocate({ parts: [kit[0]!], units, occupancy: next, start: d(S), end: d(E) }))
      .toEqual({ ok: true, assignments: [{ modelId: KAYAK, unitId: "k2" }] });
  });
  it("одиниця в ремонті недоступна з моменту відправлення", () => {
    const repaired = [unit("k1", KAYAK, "K-001", d("2026-05-11T09:00:00Z")), unit("k2", KAYAK, "K-002", d("2026-05-01T00:00:00Z"))];
    expect(allocate({ parts: [kit[0]!], units: repaired, occupancy: [], start: d(S), end: d(E) }).ok).toBe(false);
    // До моменту ремонту вона ще могла бути заброньована.
    expect(countFree(KAYAK, repaired, [], { start: d("2026-05-10T00:00:00Z"), end: d("2026-05-11T09:00:00Z") })).toBe(1);
  });
  it("порожній інтервал або нульова кількість — помилка", () => {
    expect(() => allocate({ parts: kit, units, occupancy: [], start: d(S), end: d(S) })).toThrow();
    expect(() => allocate({ parts: [{ ...kit[0]!, quantity: 0 }], units, occupancy: [], start: d(S), end: d(E) })).toThrow();
  });
});

describe("комплект атомарно", () => {
  it("усі частини доступні — призначено всі", () => {
    const r = allocate({ parts: kit, units, occupancy: [], start: d(S), end: d(E) });
    expect(r).toEqual({ ok: true, assignments: [
      { modelId: KAYAK, unitId: "k1" }, { modelId: PADDLE, unitId: "p1" }, { modelId: PADDLE, unitId: "p2" },
      { modelId: VEST, unitId: "v1" }, { modelId: VEST, unitId: "v2" },
    ] });
  });
  it("нестача однієї частини — нічого не призначено, відповідь каже, чого бракує", () => {
    const r = allocate({ parts: kit, units, occupancy: [occ("v2", "b0", S, E, 30)], start: d(S), end: d(E) });
    expect(r).toEqual({ ok: false, missing: [{ modelId: VEST, required: 2, available: 1 }] });
  });
  it("перелічує всі частини, яких бракує", () => {
    const busy = [occ("k1", "a", S, E), occ("k2", "b", S, E), occ("p1", "c", S, E, 30), occ("p2", "d", S, E, 30)];
    expect(allocate({ parts: kit, units, occupancy: busy, start: d(S), end: d(E) })).toEqual({
      ok: false,
      missing: [{ modelId: KAYAK, required: 1, available: 0 }, { modelId: PADDLE, required: 2, available: 1 }],
    });
  });
  it("одна модель двічі в запиті рахується разом", () => {
    const parts = [{ modelId: PADDLE, quantity: 2, maintenanceMinutes: 30 }, { modelId: PADDLE, quantity: 2, maintenanceMinutes: 30 }];
    expect(allocate({ parts, units, occupancy: [], start: d(S), end: d(E) })).toEqual({ ok: false, missing: [{ modelId: PADDLE, required: 4, available: 3 }] });
  });
});

describe("календар доступності", () => {
  it("день вільний, лише якщо одиниця вільна весь день у поясі пункту", () => {
    const days = localCalendar("2026-05-10", 3, "Europe/Kyiv");
    const r = dayAvailability(KAYAK, days, units, [occ("k1", "b0", "2026-05-10T12:00:00+03:00", "2026-05-11T09:00:00+03:00")]);
    expect(r).toEqual([
      { date: "2026-05-10", freeUnits: 1, totalUnits: 2 },
      { date: "2026-05-11", freeUnits: 1, totalUnits: 2 },
      { date: "2026-05-12", freeUnits: 2, totalUnits: 2 },
    ]);
  });
  it("регресія: одиниця в ремонті не входить у «всього» з дня відправлення", () => {
    const days = localCalendar("2026-05-10", 2, "Europe/Kyiv");
    const withRepair = [unit("k1", KAYAK, "K-001", d("2026-05-11T12:00:00+03:00")), unit("k2", KAYAK, "K-002")];
    expect(dayAvailability(KAYAK, days, withRepair, [])).toEqual([
      { date: "2026-05-10", freeUnits: 2, totalUnits: 2 },
      { date: "2026-05-11", freeUnits: 1, totalUnits: 1 },
    ]);
  });
});

describe("переназначення", () => {
  it("ремонт: бронь переходить на іншу одиницю, без вільної — «під загрозою»", () => {
    const occupancy = [occ("k1", "b1", S, E), occ("k1", "b2", "2026-05-12T10:00:00Z", "2026-05-13T10:00:00Z"), occ("k2", "b3", S, E)];
    const affected = [
      { ownerKey: "b2", modelId: KAYAK, unitId: "k1", start: d("2026-05-12T10:00:00Z"), blockedUntil: blockedUntil(d("2026-05-13T10:00:00Z"), 180) },
      { ownerKey: "b1", modelId: KAYAK, unitId: "k1", start: d(S), blockedUntil: blockedUntil(d(E), 180) },
    ];
    expect(reassign({ affected, units, occupancy, excludeUnitIds: ["k1"] })).toEqual({
      reassigned: [{ ownerKey: "b2", fromUnitId: "k1", toUnitId: "k2" }],
      atRisk: ["b1"],
    });
  });
  it("дві броні не переходять на одну одиницю з перетином", () => {
    const three = [...units, unit("k3", KAYAK, "K-003")];
    const affected = ["x1", "x2"].map((id) => ({ ownerKey: id, modelId: KAYAK, unitId: "k1", start: d(S), blockedUntil: d(E) }));
    const r = reassign({ affected, units: three, occupancy: [], excludeUnitIds: ["k1"] });
    expect(r.reassigned.map((x) => x.toUnitId)).toEqual(["k2", "k3"]);
  });
  it("пізнє повернення з підміною: наступна бронь цієї одиниці переходить на іншу", () => {
    // b1 мала повернутись 10:00, о 12:00 ще не повернута → одиниця зайнята щонайменше до 15:00.
    const occupancy = [occ("k1", "b1", "2026-05-09T10:00:00Z", S), occ("k1", "b2", "2026-05-10T14:00:00Z", E), occ("k1", "b0", "2026-05-01T10:00:00Z", "2026-05-02T10:00:00Z")];
    const conflicts = conflictsAfterLateReturn({ unitId: "k1", lateBookingId: "b1", lateBookingStart: d("2026-05-09T10:00:00Z"), busyUntil: blockedUntil(d("2026-05-10T12:00:00Z"), 180), occupancy });
    expect(conflicts.map((c) => c.ownerKey)).toEqual(["b2"]);
    const r = reassign({
      affected: conflicts.map((c) => ({ ownerKey: c.ownerKey, modelId: KAYAK, unitId: c.unitId, start: c.start, blockedUntil: c.blockedUntil })),
      units, occupancy, excludeUnitIds: ["k1"],
    });
    expect(r).toEqual({ reassigned: [{ ownerKey: "b2", fromUnitId: "k1", toUnitId: "k2" }], atRisk: [] });
  });
  it("пізнє повернення без підміни — наступна бронь «під загрозою»", () => {
    const occupancy = [occ("k1", "b2", "2026-05-10T14:00:00Z", E), occ("k2", "b3", S, E)];
    const r = reassign({
      affected: [{ ownerKey: "b2", modelId: KAYAK, unitId: "k1", start: d("2026-05-10T14:00:00Z"), blockedUntil: blockedUntil(d(E), 180) }],
      units, occupancy, excludeUnitIds: ["k1"],
    });
    expect(r).toEqual({ reassigned: [], atRisk: ["b2"] });
  });
});
