import { describe, expect, it } from "vitest";
import { applyDiscountAndRound, divRoundHalfUp, priceFrom, quote, tierFor } from "../src/index.ts";
import { d, kayakPart, kayakTariff, kitParts } from "./fixtures.ts";

const kyiv = (start: string, end: string, extra = {}) =>
  quote({ parts: [kayakPart], discountPercent: 0, start: d(start), end: d(end), zone: "Europe/Kyiv", ...extra });

describe("ступені тарифу", () => {
  it.each([
    [1, "day1"], [2, "days2to6"], [6, "days2to6"], [7, "days7plus"], [30, "days7plus"],
  ] as const)("%i діб → %s", (n, tier) => expect(tierFor(n)).toBe(tier));
  it.each([0, -1, 1.5])("некоректна кількість діб %s — помилка", (n) => expect(() => tierFor(n)).toThrow());

  it("ступінь визначається загальною довжиною: 7 діб — усі доби за ставкою 7+", () => {
    // Пн 04.05 — Пн 11.05: 5 буднів + 2 вихідні.
    const q = kyiv("2026-05-04T10:00:00+03:00", "2026-05-11T10:00:00+03:00");
    expect(q.tier).toBe("days7plus");
    expect(q.lines[0]!.days.map((x) => x.amountCentiMinor)).toEqual([
      6_000_000, 6_000_000, 6_000_000, 6_000_000, 6_000_000, 7_500_000, 7_500_000,
    ]);
    expect(q.totalMinor).toBe(5 * 60_000 + 2 * 75_000);
  });
  it("6 діб → ставка 2–6", () => {
    const q = kyiv("2026-05-04T10:00:00+03:00", "2026-05-10T10:00:00+03:00");
    expect(q).toMatchObject({ dayCount: 6, tier: "days2to6", totalMinor: 5 * 70_000 + 87_500 });
  });
  it("1 доба в будень", () => {
    expect(kyiv("2026-05-05T10:00:00+03:00", "2026-05-06T09:00:00+03:00")).toMatchObject({ tier: "day1", totalMinor: 80_000 });
  });
});

describe("вихідні та часові пояси", () => {
  it("субота дорожча на коефіцієнт моделі", () => {
    expect(kyiv("2026-05-02T10:00:00+03:00", "2026-05-03T10:00:00+03:00").totalMinor).toBe(100_000);
  });
  it("вихідні за календарем пункту: п'ятниця 23:30 у Варшаві = субота в Києві", () => {
    const start = "2026-05-01T23:30:00+02:00"; // Київ: субота 00:30
    const end = "2026-05-02T23:30:00+02:00";
    const warsaw = quote({ parts: [{ ...kayakPart, tariff: { ...kayakTariff, currency: "PLN" } }], discountPercent: 0, start: d(start), end: d(end), zone: "Europe/Warsaw" });
    const kyivQ = quote({ parts: [kayakPart], discountPercent: 0, start: d(start), end: d(end), zone: "Europe/Kyiv" });
    expect(warsaw.lines[0]!.days[0]!.weekend).toBe(false);
    expect(kyivQ.lines[0]!.days[0]!.weekend).toBe(true);
  });
  it("перехід на літній час: 23 години між 10:00 і 10:00 — одна доба", () => {
    expect(kyiv("2026-03-28T10:00:00+02:00", "2026-03-29T10:00:00+03:00")).toMatchObject({ dayCount: 1, tier: "day1" });
  });
  it("перехід на зимовий час: 25 годин між 10:00 і 10:00 — одна доба, не дві", () => {
    expect(kyiv("2026-10-24T10:00:00+03:00", "2026-10-25T10:00:00+02:00")).toMatchObject({ dayCount: 1 });
  });
});

describe("комплект", () => {
  it("сума частин мінус знижка, округлення один раз", () => {
    // Сб: байдарка 1000.00, 2 весла 2×100.01×1.33, 2 жилети 2×50.00.
    const q = quote({ parts: kitParts, discountPercent: 10, start: d("2026-05-02T10:00:00+03:00"), end: d("2026-05-03T10:00:00+03:00"), zone: "Europe/Kyiv" });
    const subtotal = 80_000 * 125 + 2 * 10_001 * 133 + 2 * 5_000 * 100;
    expect(q.subtotalCentiMinor).toBe(subtotal);
    // 13_660_266 × 0.9 / 100 = 122_942.394 → 122_942: дробові соті частки живуть до самого кінця.
    expect(q.totalMinor).toBe(122_942);
    expect(q.depositMinor).toBe(300_000 + 2 * 20_000 + 2 * 10_000);
    expect(q.lateFeePerHourMinor).toBe(5_000 + 2 * 500 + 2 * 500);
  });
  it("округлення лише в підсумку: половина копійки йде вгору один раз", () => {
    // 2 доби по 100.005 (з урахуванням коефіцієнта) = 200.01, а не 100.01 + 100.01.
    const part = { ...kitParts[1]!, quantity: 1, tariff: { ...kitParts[1]!.tariff, days2to6: 7_519, weekendPercent: 133 } };
    const q = quote({ parts: [part], discountPercent: 0, start: d("2026-05-02T10:00:00+03:00"), end: d("2026-05-04T10:00:00+03:00"), zone: "Europe/Kyiv" });
    expect(q.lines[0]!.days.map((x) => x.amountCentiMinor)).toEqual([1_000_027, 1_000_027]);
    expect(q.totalMinor).toBe(20_001);
  });
  it("частини в різних валютах — помилка", () => {
    const parts = [kayakPart, { ...kayakPart, tariff: { ...kayakTariff, currency: "PLN" as const } }];
    expect(() => quote({ parts, discountPercent: 0, start: d("2026-05-02T10:00:00Z"), end: d("2026-05-03T10:00:00Z"), zone: "Europe/Kyiv" })).toThrow();
  });
  it("без частин або з нульовою кількістю — помилка", () => {
    const base = { discountPercent: 0, start: d("2026-05-02T10:00:00Z"), end: d("2026-05-03T10:00:00Z"), zone: "Europe/Kyiv" as const };
    expect(() => quote({ ...base, parts: [] })).toThrow();
    expect(() => quote({ ...base, parts: [{ ...kayakPart, quantity: 0 }] })).toThrow();
  });
});

describe("гроші", () => {
  it("округлення половини вгору", () => {
    expect(divRoundHalfUp(5, 10)).toBe(1);
    expect(divRoundHalfUp(4, 10)).toBe(0);
    expect(() => divRoundHalfUp(-1, 10)).toThrow();
    expect(() => divRoundHalfUp(1.5, 10)).toThrow();
  });
  it("знижка поза 0..100 — помилка", () => {
    expect(() => applyDiscountAndRound(100, 101)).toThrow();
  });
  it("ціна «від» — найнижча ставка", () => {
    expect(priceFrom(kayakTariff)).toBe(60_000);
  });
});
