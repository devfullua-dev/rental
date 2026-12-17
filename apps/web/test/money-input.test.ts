// Регресія: розбір суми штрафу був у двох копіях (форма й Server Action) — тепер одна функція для обох.
import { describe, expect, it } from "vitest";
import { fineInput, parseMajorAmount } from "../src/lib/money-input.ts";

describe("сума в основних одиницях → мінорні", () => {
  it("кома чи крапка, до двох знаків, цілочисельно", () => {
    expect(parseMajorAmount("200,50")).toBe(20_050);
    expect(parseMajorAmount("200.5")).toBe(20_050);
    expect(parseMajorAmount(" 50 ")).toBe(5_000);
    expect(parseMajorAmount("0,07")).toBe(7);
  });
  it("порожньо — відсутнє значення; інший формат — NaN, а не тихий нуль", () => {
    expect(parseMajorAmount("")).toBeUndefined();
    expect(parseMajorAmount(undefined)).toBeUndefined();
    for (const bad of ["1,234", "-5", "1e3", "12,", "абв", "1 000"]) expect(parseMajorAmount(bad)).toBeNaN();
  });
  it("поле форми amount стає amountMinor схеми, решта полів без змін", () => {
    expect(fineInput({ bookingId: "b", amount: "12,30" })).toEqual({ bookingId: "b", amountMinor: 1_230 });
  });
});
