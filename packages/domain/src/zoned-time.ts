// Єдиний модуль переводу моментів у часовий пояс пункту (date-fns + @date-fns/tz).
// Поточний час сюди не потрапляє: усе, що залежить від «зараз», отримує його параметром.
import { TZDate, tz } from "@date-fns/tz";
import { addDays, addMinutes, format, isWeekend, startOfDay } from "date-fns";
import type { TimeZone } from "@rental/contracts";

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;

const at = (zone: TimeZone) => ({ in: tz(zone) });
const plain = (d: Date): Date => new Date(d.getTime());

/** Календарна дата моменту в поясі пункту: `YYYY-MM-DD`. */
export const localDateOf = (instant: Date, zone: TimeZone): string => format(instant, "yyyy-MM-dd", at(zone));

/** Момент початку календарної дати в поясі пункту. */
export const startOfLocalDate = (date: string, zone: TimeZone): Date => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  // Полудень UTC гарантовано лежить у потрібній даті для поясів Європи; далі — початок доби в поясі.
  const result = plain(startOfDay(new Date(Date.UTC(y, m - 1, d, 12)), at(zone)));
  if (localDateOf(result, zone) !== date) throw new Error(`startOfLocalDate: некоректна дата ${date}`);
  return result;
};

/** Додати календарні доби, зберігаючи настінний час пункту (23 чи 25 годин у дні переходу). */
export const addLocalDays = (instant: Date, days: number, zone: TimeZone): Date => plain(addDays(instant, days, at(zone)));

export const addLocalDaysToDate = (date: string, days: number, zone: TimeZone): string =>
  localDateOf(addLocalDays(startOfLocalDate(date, zone), days, zone), zone);

export const isLocalWeekend = (instant: Date, zone: TimeZone): boolean => isWeekend(instant, at(zone));

export const addMinutesExact = (instant: Date, minutes: number): Date => plain(addMinutes(instant, minutes));

export interface LocalDay {
  /** Дата початку доби в поясі пункту. */
  date: string;
  start: Date;
  end: Date;
  weekend: boolean;
}

/**
 * Доби оренди за календарем пункту: кожна починається в той самий настінний час, що й бронь.
 * Остання доба може бути неповною — вона все одно рахується як доба.
 * Перехід на літній/зимовий час не додає і не губить годин: доба — це календарна доба.
 */
export const rentalDays = (start: Date, end: Date, zone: TimeZone): LocalDay[] => {
  if (!(end.getTime() > start.getTime())) throw new Error("rentalDays: кінець має бути після початку");
  const days: LocalDay[] = [];
  for (let i = 0; ; i += 1) {
    const dayStart = addLocalDays(start, i, zone);
    if (dayStart.getTime() >= end.getTime()) break;
    const dayEnd = addLocalDays(start, i + 1, zone);
    days.push({
      date: localDateOf(dayStart, zone),
      start: dayStart,
      end: dayEnd.getTime() < end.getTime() ? dayEnd : end,
      weekend: isLocalWeekend(dayStart, zone),
    });
  }
  return days;
};

/** Межі календарних днів [from, from + count) у поясі пункту. */
export const localCalendar = (from: string, count: number, zone: TimeZone): LocalDay[] => {
  const first = startOfLocalDate(from, zone);
  return Array.from({ length: count }, (_, i) => {
    const start = addLocalDays(first, i, zone);
    return { date: localDateOf(start, zone), start, end: addLocalDays(first, i + 1, zone), weekend: isLocalWeekend(start, zone) };
  });
};

/** Помилка переводу місцевого часу: такого часу немає (перехід на літній) або він неоднозначний (на зимовий). */
export class LocalTimeError extends Error {
  readonly reason: "nonexistent" | "ambiguous";
  constructor(reason: "nonexistent" | "ambiguous", local: string) {
    super(`місцевий час ${local}: ${reason}`);
    this.name = "LocalTimeError";
    this.reason = reason;
  }
}

/** Момент → місцевий час пункту `YYYY-MM-DDTHH:mm`. */
export const toLocalDateTime = (instant: Date, zone: TimeZone): string => format(instant, "yyyy-MM-dd'T'HH:mm", at(zone));

/**
 * Місцевий час пункту `YYYY-MM-DDTHH:mm` → момент. Суворо: час, якого не існує (03:30 у день переходу
 * на літній), чи неоднозначний (03:30 у день переходу на зимовий) — явна помилка, а не здогадка.
 */
export const fromLocalDateTime = (local: string, zone: TimeZone): Date => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) throw new LocalTimeError("nonexistent", local);
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const result = plain(new TZDate(y, mo - 1, d, h, mi, zone));
  if (toLocalDateTime(result, zone) !== local) throw new LocalTimeError("nonexistent", local);
  for (const shift of [-HOUR_MS, HOUR_MS]) {
    if (toLocalDateTime(new Date(result.getTime() + shift), zone) === local) throw new LocalTimeError("ambiguous", local);
  }
  return result;
};
