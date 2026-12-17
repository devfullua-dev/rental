// Форматування без конвертації часових поясів: API вже повертає місцевий час пункту.
import type { Currency } from "@rental/contracts";
import { t } from "./i18n.ts";

/** Ціле в мінорних одиницях → «1 234,56 грн». Без плаваючої точки. */
export const formatMoney = (amountMinor: number, currency: Currency): string => {
  const major = Math.floor(amountMinor / 100);
  const minor = String(amountMinor % 100).padStart(2, "0");
  const grouped = String(major).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
  return `${grouped},${minor}\u00a0${t(`currency.${currency}`)}`;
};

/** Соті частки мінорної одиниці (розбивка по добах) → гроші з точністю до копійки для показу. */
export const formatCentiMinor = (centiMinor: number, currency: Currency): string => formatMoney(Math.round(centiMinor / 100), currency);

/** `YYYY-MM-DDTHH:mm` → `DD.MM.YYYY HH:mm`. */
export const formatLocal = (local: string): string => {
  const [date, time] = local.split("T") as [string, string];
  const [y, m, d] = date.split("-");
  return `${d}.${m}.${y} ${time}`;
};

/** `YYYY-MM-DD` → `DD.MM.YYYY`. */
export const formatDate = (date: string): string => {
  const [y, m, d] = date.split("-");
  return `${d}.${m}.${y}`;
};
