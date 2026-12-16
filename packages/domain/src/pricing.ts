// Ціна: ступені тарифу за загальною довжиною броні, вихідні за календарем пункту,
// комплект = сума частин мінус знижка, округлення один раз у підсумку.
import type { Currency, PriceDay, PriceTier, Quote, QuoteLine, Tariff, TimeZone } from "@rental/contracts";
import { applyDiscountAndRound, sum } from "./money.ts";
import { rentalDays } from "./zoned-time.ts";

export interface PricedPart {
  modelId: string;
  modelName: string;
  quantity: number;
  tariff: Tariff;
}

export interface QuoteInput {
  parts: readonly PricedPart[];
  /** 0 для окремої моделі. */
  discountPercent: number;
  start: Date;
  end: Date;
  zone: TimeZone;
}

export const tierFor = (dayCount: number): PriceTier => {
  if (!Number.isInteger(dayCount) || dayCount < 1) throw new RangeError(`некоректна кількість діб: ${dayCount}`);
  if (dayCount === 1) return "day1";
  return dayCount <= 6 ? "days2to6" : "days7plus";
};

export const dailyRate = (tariff: Tariff, tier: PriceTier): number => tariff[tier];

const currencyOf = (parts: readonly PricedPart[]): Currency => {
  const first = parts[0];
  if (!first) throw new RangeError("ціна: немає жодної частини");
  if (parts.some((p) => p.tariff.currency !== first.tariff.currency)) throw new RangeError("ціна: частини в різних валютах");
  return first.tariff.currency;
};

export const quote = (input: QuoteInput): Quote => {
  const currency = currencyOf(input.parts);
  const days = rentalDays(input.start, input.end, input.zone);
  const tier = tierFor(days.length);

  const lines: QuoteLine[] = input.parts.map((part) => {
    if (!Number.isInteger(part.quantity) || part.quantity < 1) throw new RangeError("кількість має бути додатним цілим");
    const rate = dailyRate(part.tariff, tier);
    const priced: PriceDay[] = days.map((day) => ({
      date: day.date,
      weekend: day.weekend,
      // rate × відсоток = соті частки мінорної одиниці, ціле число.
      amountCentiMinor: rate * (day.weekend ? part.tariff.weekendPercent : 100) * part.quantity,
    }));
    return {
      modelId: part.modelId,
      modelName: part.modelName,
      quantity: part.quantity,
      days: priced,
      subtotalCentiMinor: sum(priced.map((d) => d.amountCentiMinor)),
      depositMinor: part.tariff.deposit * part.quantity,
    };
  });

  const subtotalCentiMinor = sum(lines.map((l) => l.subtotalCentiMinor));
  return {
    currency,
    dayCount: days.length,
    tier,
    lines,
    discountPercent: input.discountPercent,
    subtotalCentiMinor,
    totalMinor: applyDiscountAndRound(subtotalCentiMinor, input.discountPercent),
    depositMinor: sum(lines.map((l) => l.depositMinor)),
    lateFeePerHourMinor: sum(input.parts.map((p) => p.tariff.lateFeePerHour * p.quantity)),
    // Ціна доби для ліміту штрафу — ставка ступеня броні без коефіцієнта вихідних.
    lateFeeDayCapMinor: sum(input.parts.map((p) => dailyRate(p.tariff, tier) * p.quantity)),
  };
};

/** Найнижча ціна доби моделі для «ціна від». */
export const priceFrom = (tariff: Tariff): number => Math.min(tariff.day1, tariff.days2to6, tariff.days7plus);
