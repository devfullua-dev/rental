import { describe, expect, it } from "vitest";
import { cancellationTerms, lateFee, quote, settleDeposit } from "../src/index.ts";
import { d, kayakPart, kitParts } from "./fixtures.ts";

const start = "2026-05-02T10:00:00+03:00";
const q = quote({ parts: [kayakPart], discountPercent: 0, start: d(start), end: d("2026-05-05T10:00:00+03:00"), zone: "Europe/Kyiv" });

describe("відміна", () => {
  it("понад 48 годин — безкоштовно", () => {
    expect(cancellationTerms(q, d(start), d("2026-04-30T09:59:59+03:00"))).toEqual({ free: true, retainedMinor: 0 });
  });
  it("рівно 48 годин — уже утримання першої доби", () => {
    // Перша доба — субота за ставкою 2–6: 700.00 × 1.25.
    expect(cancellationTerms(q, d(start), d("2026-04-30T10:00:00+03:00"))).toEqual({ free: false, retainedMinor: 87_500 });
  });
  it("комплект: перша доба зі знижкою комплекту", () => {
    const kit = quote({ parts: kitParts, discountPercent: 10, start: d(start), end: d("2026-05-03T10:00:00+03:00"), zone: "Europe/Kyiv" });
    expect(cancellationTerms(kit, d(start), d(start)).retainedMinor).toBe(kit.totalMinor);
  });
});

describe("пізнє повернення", () => {
  const rates = { lateFeePerHourMinor: 5_000, lateFeeDayCapMinor: 70_000 };
  const due = d("2026-05-05T10:00:00+03:00");
  it("вчасно — без штрафу", () => {
    expect(lateFee(rates, due, due)).toEqual({ overdueHours: 0, amountMinor: 0 });
  });
  it("кожна почата година", () => {
    expect(lateFee(rates, due, d("2026-05-05T10:01:00+03:00"))).toEqual({ overdueHours: 1, amountMinor: 5_000 });
    expect(lateFee(rates, due, d("2026-05-05T12:30:00+03:00"))).toEqual({ overdueHours: 3, amountMinor: 15_000 });
  });
  it("не більше ціни доби за кожну прострочену добу", () => {
    expect(lateFee(rates, due, d("2026-05-05T23:00:00+03:00")).amountMinor).toBe(65_000);
    expect(lateFee(rates, due, d("2026-05-06T09:00:00+03:00")).amountMinor).toBe(70_000);
    // 26 годин: доба (ліміт 700) + 2 години.
    expect(lateFee(rates, due, d("2026-05-06T12:00:00+03:00"))).toEqual({ overdueHours: 26, amountMinor: 80_000 });
  });
  it("перехід на зимовий час: рахуються реальні години", () => {
    const dueDst = d("2026-10-25T02:00:00+03:00");
    expect(lateFee(rates, dueDst, d("2026-10-25T03:00:00+02:00")).overdueHours).toBe(2);
  });
});

describe("застава", () => {
  it("повертається мінус штрафи", () => {
    expect(settleDeposit(q, [15_000, 10_000])).toEqual({ currency: "UAH", heldMinor: 300_000, penaltiesMinor: 25_000, refundMinor: 275_000, outstandingMinor: 0 });
  });
  it("штрафи понад заставу — до доплати", () => {
    expect(settleDeposit(q, [350_000])).toMatchObject({ refundMinor: 0, outstandingMinor: 50_000 });
  });
});
