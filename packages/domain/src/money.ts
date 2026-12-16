// Цілочисельна арифметика грошей. Плаваючої точки немає.

const assertSafeInt = (n: number, what: string) => {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${what}: очікується безпечне ціле, отримано ${n}`);
};

/** Ділення з округленням половини вгору для невід'ємних цілих. */
export const divRoundHalfUp = (numerator: number, denominator: number): number => {
  assertSafeInt(numerator, "divRoundHalfUp numerator");
  assertSafeInt(denominator, "divRoundHalfUp denominator");
  if (numerator < 0 || denominator <= 0) throw new RangeError("divRoundHalfUp: лише невід'ємні значення");
  const q = Math.floor(numerator / denominator);
  const r = numerator - q * denominator;
  return r * 2 >= denominator ? q + 1 : q;
};

export const sum = (values: readonly number[]): number =>
  values.reduce((acc, v) => {
    const next = acc + v;
    assertSafeInt(next, "sum");
    return next;
  }, 0);

/** Сотих частках мінорної одиниці → мінорні одиниці після знижки, з одним округленням. */
export const applyDiscountAndRound = (centiMinor: number, discountPercent: number): number => {
  if (!Number.isInteger(discountPercent) || discountPercent < 0 || discountPercent > 100) {
    throw new RangeError(`знижка має бути цілим 0..100, отримано ${discountPercent}`);
  }
  return divRoundHalfUp(centiMinor * (100 - discountPercent), 100 * 100);
};
