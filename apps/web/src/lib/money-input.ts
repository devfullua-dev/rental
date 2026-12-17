// Сума у формі пункту: вводиться в гривнях/злотих з копійками, у схему йде в мінорних одиницях.
// Одна функція для миттєвої перевірки в браузері й для Server Action (регресія: дві копії розбору в різних файлах).

const MAJOR_AMOUNT = /^(\d{1,9})(?:[.,](\d{1,2}))?$/;

/** «123,45» чи «123.45» → 12345, цілочисельно. Порожньо — undefined (поле обов'язкове), інший формат — NaN (помилка схеми). */
export const parseMajorAmount = (value: unknown): number | undefined => {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const m = MAJOR_AMOUNT.exec(value.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : Number.NaN;
};

/** Поле форми `amount` (основні одиниці) → `amountMinor` схеми FineRequest. */
export const fineInput = (raw: Record<string, unknown>): Record<string, unknown> => {
  const { amount, ...rest } = raw;
  return { ...rest, amountMinor: parseMajorAmount(amount) };
};
