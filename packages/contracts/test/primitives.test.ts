import { describe, expect, it } from "vitest";
import { z } from "zod";
import { BookingTarget, Instant, Interval, LocalInterval, MinorUnits, Money, toFieldErrors } from "../src/index.ts";

describe("Money", () => {
  it("приймає цілі мінорні одиниці", () => {
    expect(Money.parse({ amountMinor: 12345, currency: "UAH" })).toEqual({ amountMinor: 12345, currency: "UAH" });
  });
  it.each([12.5, -1, Number.NaN, "100", 2 ** 60])("відхиляє %s", (v) => {
    expect(MinorUnits.safeParse(v).success).toBe(false);
  });
  it("відхиляє невідому валюту", () => {
    expect(Money.safeParse({ amountMinor: 1, currency: "EUR" }).success).toBe(false);
  });
});

describe("Instant", () => {
  it("вимагає явне зміщення", () => {
    expect(Instant.safeParse("2026-03-29T10:00:00").success).toBe(false);
    expect(Instant.parse("2026-03-29T10:00:00+03:00")).toBe("2026-03-29T10:00:00+03:00");
  });
  it("відхиляє неіснуючу дату", () => {
    expect(Instant.safeParse("2026-02-30T10:00:00Z").success).toBe(false);
  });
});

describe("Interval", () => {
  it("кінець має бути після початку", () => {
    const r = Interval.safeParse({ startsAt: "2026-05-02T10:00:00Z", endsAt: "2026-05-02T10:00:00Z" });
    expect(r.success).toBe(false);
    expect(toFieldErrors((r as { error: z.ZodError }).error)).toEqual([{ path: "endsAt", code: "interval-order" }]);
  });
  it("порівнює моменти, а не рядки з різними зміщеннями", () => {
    expect(Interval.safeParse({ startsAt: "2026-05-02T10:00:00+03:00", endsAt: "2026-05-02T08:00:00Z" }).success).toBe(true);
  });
});

describe("BookingTarget", () => {
  it("розрізняє модель і комплект", () => {
    const id = "6f1c1b7e-8a4b-4c39-9a51-3b7f2a9d1e01";
    expect(BookingTarget.parse({ kind: "kit", kitId: id })).toEqual({ kind: "kit", kitId: id });
    expect(BookingTarget.safeParse({ kind: "kit", modelId: id }).success).toBe(false);
  });
});

describe("toFieldErrors", () => {
  const Form = z.object({ name: z.string().trim().min(1).max(5), email: z.email(), qty: z.int().min(1) });
  it("дає код для кожного поля, без довільних рядків", () => {
    const r = Form.safeParse({ name: "", email: "x", qty: 0 });
    expect(r.success).toBe(false);
    expect(toFieldErrors(r.error!)).toEqual([
      { path: "name", code: "required" },
      { path: "email", code: "invalid" },
      { path: "qty", code: "too-small" },
    ]);
  });
  it("відсутнє поле — required, задовге — too-long", () => {
    const r = Form.safeParse({ name: "abcdef", qty: 1 });
    expect(toFieldErrors(r.error!)).toEqual([
      { path: "name", code: "too-long" },
      { path: "email", code: "required" },
    ]);
  });
});

describe("LocalInterval (місцевий час пункту)", () => {
  it("приймає YYYY-MM-DDTHH:mm і перевіряє порядок", () => {
    expect(LocalInterval.parse({ startsAt: "2026-05-01T10:00", endsAt: "2026-05-02T09:00" })).toEqual({ startsAt: "2026-05-01T10:00", endsAt: "2026-05-02T09:00" });
    const r = LocalInterval.safeParse({ startsAt: "2026-05-02T10:00", endsAt: "2026-05-02T10:00" });
    expect(toFieldErrors(r.error!)).toEqual([{ path: "endsAt", code: "interval-order" }]);
  });
  it("обмежує довжину інтервалу (регресія: публічний розрахунок ціни на тисячі років)", () => {
    expect(LocalInterval.safeParse({ startsAt: "2026-01-01T10:00", endsAt: "2026-04-01T10:00" }).success).toBe(true);
    const r = LocalInterval.safeParse({ startsAt: "2026-01-01T10:00", endsAt: "2026-04-01T10:01" });
    expect(toFieldErrors(r.error!)).toEqual([{ path: "endsAt", code: "too-big" }]);
    const huge = LocalInterval.safeParse({ startsAt: "2026-01-01T00:00", endsAt: "9999-12-31T00:00" });
    expect(toFieldErrors(huge.error!)).toEqual([{ path: "endsAt", code: "too-big" }]);
  });
  it.each(["2026-02-30T10:00", "2026-05-01T25:00", "2026-05-01 10:00", "2026-05-01T10:00:00Z", ""])("відхиляє %s", (v) => {
    expect(LocalInterval.safeParse({ startsAt: v, endsAt: "2027-01-01T00:00" }).success).toBe(false);
  });
});
