import { describe, expect, it } from "vitest";
import { HOUR_MS, LocalTimeError, addLocalDaysToDate, fromLocalDateTime, localCalendar, localDateOf, rentalDays, startOfLocalDate, toLocalDateTime } from "../src/index.ts";

const d = (s: string) => new Date(s);
const hours = (a: Date, b: Date) => (b.getTime() - a.getTime()) / HOUR_MS;

describe("rentalDays — доби за календарем пункту", () => {
  it("рівно 3 доби", () => {
    const days = rentalDays(d("2026-05-01T10:00:00+03:00"), d("2026-05-04T10:00:00+03:00"), "Europe/Kyiv");
    expect(days.map((x) => x.date)).toEqual(["2026-05-01", "2026-05-02", "2026-05-03"]);
    expect(days.map((x) => x.weekend)).toEqual([false, true, true]);
  });
  it("почата доба рахується", () => {
    expect(rentalDays(d("2026-05-01T10:00:00+03:00"), d("2026-05-02T10:01:00+03:00"), "Europe/Kyiv")).toHaveLength(2);
  });
  it("перехід на літній час (Київ, 29.03): доба 23 год — одна доба, без втрачених годин", () => {
    const start = d("2026-03-28T10:00:00+02:00");
    const end = d("2026-03-29T10:00:00+03:00");
    expect(hours(start, end)).toBe(23);
    const days = rentalDays(start, end, "Europe/Kyiv");
    expect(days).toHaveLength(1);
    expect(days[0]!.end).toEqual(end);
  });
  it("перехід на зимовий час (Варшава, 25.10): доба 25 год — одна доба, без зайвих годин", () => {
    const start = d("2026-10-24T10:00:00+02:00");
    const end = d("2026-10-25T10:00:00+01:00");
    expect(hours(start, end)).toBe(25);
    expect(rentalDays(start, end, "Europe/Warsaw")).toHaveLength(1);
  });
  it("рівно 24 години через перехід на літній час — це вже 2 доби (почата доба)", () => {
    const start = d("2026-03-28T10:00:00+02:00");
    expect(rentalDays(start, new Date(start.getTime() + 24 * HOUR_MS), "Europe/Kyiv")).toHaveLength(2);
  });
  it("вихідні визначаються за календарем пункту, а не UTC", () => {
    // 2026-05-02 00:30 у Києві — субота, а в UTC ще п'ятниця 21:30.
    const days = rentalDays(d("2026-05-01T21:30:00Z"), d("2026-05-02T21:30:00Z"), "Europe/Kyiv");
    expect(days[0]).toMatchObject({ date: "2026-05-02", weekend: true });
  });
  it("порожній інтервал — помилка", () => {
    expect(() => rentalDays(d("2026-05-01T10:00:00Z"), d("2026-05-01T10:00:00Z"), "Europe/Kyiv")).toThrow();
  });
});

describe("календар пункту", () => {
  it("день переходу триває 23 години", () => {
    const [day] = localCalendar("2026-03-29", 1, "Europe/Kyiv");
    expect(hours(day!.start, day!.end)).toBe(23);
    expect(day!.start.toISOString()).toBe("2026-03-28T22:00:00.000Z");
  });
  it("round-trip дати", () => {
    for (const zone of ["Europe/Kyiv", "Europe/Warsaw"] as const) {
      for (const date of ["2026-01-01", "2026-03-29", "2026-10-25", "2026-12-31"]) {
        expect(localDateOf(startOfLocalDate(date, zone), zone)).toBe(date);
      }
    }
  });
  it("некоректна дата — помилка", () => {
    expect(() => startOfLocalDate("2026-02-30", "Europe/Kyiv")).toThrow();
  });
  it("додає календарні дні", () => {
    expect(addLocalDaysToDate("2026-03-28", 2, "Europe/Warsaw")).toBe("2026-03-30");
    expect(localCalendar("2026-05-01", 60, "Europe/Kyiv")).toHaveLength(60);
  });
});

describe("місцевий час пункту ↔ момент", () => {
  it("round-trip у звичайний день", () => {
    expect(fromLocalDateTime("2026-05-01T10:00", "Europe/Kyiv")).toEqual(new Date("2026-05-01T07:00:00Z"));
    expect(toLocalDateTime(new Date("2026-05-01T07:00:00Z"), "Europe/Warsaw")).toBe("2026-05-01T09:00");
  });
  it("часу, якого не існує при переході на літній, — помилка", () => {
    expect(() => fromLocalDateTime("2026-03-29T03:30", "Europe/Kyiv")).toThrow(LocalTimeError);
    expect(fromLocalDateTime("2026-03-29T04:00", "Europe/Kyiv")).toEqual(new Date("2026-03-29T01:00:00Z"));
  });
  it("неоднозначний час при переході на зимовий — помилка", () => {
    expect(() => fromLocalDateTime("2026-10-25T02:30", "Europe/Warsaw")).toThrow(/ambiguous/);
    expect(fromLocalDateTime("2026-10-25T04:00", "Europe/Warsaw")).toEqual(new Date("2026-10-25T03:00:00Z"));
  });
  it("некоректний формат чи дата — помилка", () => {
    expect(() => fromLocalDateTime("2026-02-30T10:00", "Europe/Kyiv")).toThrow();
    expect(() => fromLocalDateTime("2026-05-01 10:00", "Europe/Kyiv")).toThrow();
  });
});
