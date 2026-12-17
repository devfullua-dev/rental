// Поля помилки для логу без персональних даних — спільні для api і worker.

const PG_CODE = /^[0-9A-Z]{5}$/;

/** Код PostgreSQL і обмеження з помилки драйвера чи обгортки Drizzle (у `cause`). */
const pgDetails = (error: unknown): { code: string; constraint?: string } | undefined => {
  let node: unknown = error;
  for (let depth = 0; depth < 4 && typeof node === "object" && node !== null; depth += 1) {
    const e = node as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof e.code === "string" && PG_CODE.test(e.code)) {
      return { code: e.code, ...(typeof e.constraint === "string" && { constraint: e.constraint }) };
    }
    node = e.cause;
  }
  return undefined;
};

/**
 * Помилка бази: повідомлення драйвера й Drizzle містить текст запиту й значення параметрів (контакти клієнта),
 * тож у лог іде лише тип, код PostgreSQL, обмеження й стек. Інші помилки — власні повідомлення коду, вони лишаються.
 * Регресія: повний err з помилки БД потрапляв у лог api й worker разом із параметрами запиту.
 */
export const safeErrorFields = (error: unknown): Record<string, string> => {
  if (!(error instanceof Error)) return { type: typeof error };
  const pg = pgDetails(error);
  const isDb = pg !== undefined || error.message.startsWith("Failed query");
  const stack = (error.stack ?? "").split("\n").filter((l) => l.trimStart().startsWith("at ")).slice(0, 8).join("\n");
  return {
    type: error.name,
    ...(!isDb && { message: error.message }),
    ...(pg && { pgCode: pg.code }),
    ...(pg?.constraint && { constraint: pg.constraint }),
    stack,
  };
};
