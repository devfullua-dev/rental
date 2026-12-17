// Годинник e2e: єдине місце в тестах, де з'являються моменти часу. Час рахує сервер (заголовок Date від nginx),
// годиннику машини з тестами не довіряємо. Місцевий час пункту — лише для введення в поля форми.
import { type APIRequestContext, expect } from "@playwright/test";

export const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const serverNow = async (request: APIRequestContext): Promise<Date> => {
  const res = await request.get("/health");
  const header = res.headers()["date"];
  if (!res.ok() || !header) throw new Error(`e2e: /health відповів ${res.status()} без заголовка Date`);
  const now = new Date(header);
  if (Number.isNaN(now.getTime())) throw new Error(`e2e: некоректний заголовок Date: ${header}`);
  return now;
};

/** Момент → `YYYY-MM-DDTHH:mm` у часовому поясі пункту (формат поля datetime-local). */
export const toLocal = (instant: Date, timeZone: string): string => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

/** Календарна дата + N діб (чиста календарна арифметика, без часових поясів). */
export const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Чекає, доки час сервера перейде за вказаний момент: подія — сам час сервера, а не таймаут у тесті. */
export const waitForServerTimeAfter = async (request: APIRequestContext, instant: Date, timeoutMs: number): Promise<void> => {
  await expect
    .poll(async () => (await serverNow(request)).getTime(), { timeout: timeoutMs, intervals: [2_000] })
    .toBeGreaterThan(instant.getTime());
};

/**
 * Інтервал броні «майже зараз»: початок — наступна повна хвилина щонайменше через 1 хв, тривалість 1 хв.
 * Якщо до місцевої півночі лишилось мало часу — спершу чекаємо на новий день, щоб бронь потрапила в «сьогодні» пункту.
 */
export const imminentInterval = async (request: APIRequestContext, timeZone: string) => {
  let now = await serverNow(request);
  if (toLocal(now, timeZone).slice(11) >= "23:55") {
    const today = toLocal(now, timeZone).slice(0, 10);
    await expect.poll(async () => toLocal(await serverNow(request), timeZone).slice(0, 10), { timeout: 10 * MINUTE_MS, intervals: [5_000] }).not.toBe(today);
    now = await serverNow(request);
  }
  const start = new Date(Math.ceil((now.getTime() + MINUTE_MS) / MINUTE_MS) * MINUTE_MS);
  const end = new Date(start.getTime() + MINUTE_MS);
  return { start, end, local: { start: toLocal(start, timeZone), end: toLocal(end, timeZone) } };
};

/** Дата пункту через N діб від сьогодні (за часом сервера). */
export const localDateIn = async (request: APIRequestContext, timeZone: string, days: number): Promise<string> =>
  addDays(toLocal(await serverNow(request), timeZone).slice(0, 10), days);
