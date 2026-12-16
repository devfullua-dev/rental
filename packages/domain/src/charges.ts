// Утримання при відміні, штраф за пізнє повернення, розрахунок застави.
import type { DepositSettlement, Quote } from "@rental/contracts";
import { applyDiscountAndRound, sum } from "./money.ts";
import { HOUR_MS } from "./zoned-time.ts";

export const FREE_CANCELLATION_HOURS = 48;

export interface CancellationTerms {
  free: boolean;
  retainedMinor: number;
}

/** Понад 48 год до початку — безкоштовно; пізніше — утримується вартість першої доби. */
export const cancellationTerms = (q: Quote, startsAt: Date, now: Date): CancellationTerms => {
  if (startsAt.getTime() - now.getTime() > FREE_CANCELLATION_HOURS * HOUR_MS) return { free: true, retainedMinor: 0 };
  const firstDayCenti = sum(q.lines.map((l) => l.days[0]?.amountCentiMinor ?? 0));
  const retained = applyDiscountAndRound(firstDayCenti, q.discountPercent);
  return { free: false, retainedMinor: Math.min(retained, q.totalMinor) };
};

export interface LateFee {
  overdueHours: number;
  amountMinor: number;
}

/**
 * Штраф за кожну почату годину прострочення, але не більше ціни доби за кожну прострочену добу.
 * Години рахуються реальні (UTC), тож перехід часу не дає зайвих чи втрачених годин.
 */
export const lateFee = (q: Pick<Quote, "lateFeePerHourMinor" | "lateFeeDayCapMinor">, dueAt: Date, returnedAt: Date): LateFee => {
  const overdueMs = returnedAt.getTime() - dueAt.getTime();
  if (overdueMs <= 0) return { overdueHours: 0, amountMinor: 0 };
  const overdueHours = Math.ceil(overdueMs / HOUR_MS);
  const fullDays = Math.floor(overdueHours / 24);
  const restHours = overdueHours % 24;
  const perDay = Math.min(24 * q.lateFeePerHourMinor, q.lateFeeDayCapMinor);
  const rest = Math.min(restHours * q.lateFeePerHourMinor, q.lateFeeDayCapMinor);
  return { overdueHours, amountMinor: fullDays * perDay + rest };
};

/** Застава повертається мінус штрафи; штрафи понад заставу — до доплати. */
export const settleDeposit = (q: Pick<Quote, "currency" | "depositMinor">, penalties: readonly number[]): DepositSettlement => {
  const penaltiesMinor = sum(penalties);
  return {
    currency: q.currency,
    heldMinor: q.depositMinor,
    penaltiesMinor,
    refundMinor: Math.max(0, q.depositMinor - penaltiesMinor),
    outstandingMinor: Math.max(0, penaltiesMinor - q.depositMinor),
  };
};
