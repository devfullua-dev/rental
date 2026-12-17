// Рядки інтерфейсу для пошуку елементів — з того самого apps/web/messages/uk.json (тести не дублюють тексти).
// Форматування сум і дат тут написане окремо від застосунку: тест перевіряє показане, а не повторює код форматера.
import messages from "../../messages/uk.json" with { type: "json" };
import type { MessageKey } from "../../src/lib/i18n.ts";

export const t = (key: MessageKey, params: Record<string, string | number> = {}): string => {
  let value: unknown = messages;
  for (const part of key.split(".")) value = (value as Record<string, unknown>)[part];
  if (typeof value !== "string") throw new Error(`e2e: немає рядка ${key}`);
  return value.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!(name in params)) throw new Error(`e2e: ${key} — бракує параметра ${name}`);
    return String(params[name]);
  });
};

const NBSP = " ";

/** 410000, UAH → «4 100,00 грн» (нерозривні пробіли, як в інтерфейсі). */
export const money = (amountMinor: number, currency: "UAH" | "PLN"): string => {
  if (!Number.isInteger(amountMinor) || amountMinor < 0) throw new Error(`e2e: некоректна сума ${amountMinor}`);
  const major = String(Math.floor(amountMinor / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${major},${String(amountMinor % 100).padStart(2, "0")}${NBSP}${t(`currency.${currency}`)}`;
};

/** `YYYY-MM-DD` → `DD.MM.YYYY`. */
export const date = (value: string): string => value.split("-").reverse().join(".");

/** `YYYY-MM-DDTHH:mm` → `DD.MM.YYYY HH:mm`. */
export const dateTime = (value: string): string => `${date(value.slice(0, 10))} ${value.slice(11)}`;
