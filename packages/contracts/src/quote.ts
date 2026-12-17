// Розрахунок ціни з розбивкою по добах. Округлення — один раз, у підсумку.
import { z } from "zod";
import { BookingTarget, Currency, Id, LocalDate, LocalInterval, MinorUnits } from "./primitives.ts";

export const PriceTier = z.enum(["day1", "days2to6", "days7plus"]);
export type PriceTier = z.infer<typeof PriceTier>;

/**
 * Доба в розбивці. Вартість доби з коефіцієнтом вихідних може бути дробовою,
 * тому вона в сотих частках мінорної одиниці (ціле число) — без округлення до підсумку.
 */
export const PriceDay = z
  .object({ date: LocalDate, weekend: z.boolean(), amountCentiMinor: z.int().nonnegative() })
  .strict();
export type PriceDay = z.infer<typeof PriceDay>;

export const QuoteLine = z
  .object({
    modelId: Id,
    modelName: z.string(),
    quantity: z.int().positive(),
    days: z.array(PriceDay).min(1),
    subtotalCentiMinor: z.int().nonnegative(),
    depositMinor: MinorUnits,
  })
  .strict();
export type QuoteLine = z.infer<typeof QuoteLine>;

export const QuoteRequest = z.object({ locationId: Id, target: BookingTarget, interval: LocalInterval }).strict();
export type QuoteRequest = z.infer<typeof QuoteRequest>;

export const Quote = z
  .object({
    currency: Currency,
    /** Кількість діб за календарем пункту; визначає ступінь тарифу. */
    dayCount: z.int().positive(),
    tier: PriceTier,
    lines: z.array(QuoteLine).min(1),
    discountPercent: z.int().min(0).max(100),
    /** Сума частин до знижки, без округлення. */
    subtotalCentiMinor: z.int().nonnegative(),
    /** Підсумок після знижки, округлений один раз. */
    totalMinor: MinorUnits,
    depositMinor: MinorUnits,
    /** Ставки пізнього повернення, зафіксовані при бронюванні (сума по частинах). */
    lateFeePerHourMinor: MinorUnits,
    lateFeeDayCapMinor: MinorUnits,
  })
  .strict();
export type Quote = z.infer<typeof Quote>;
