// Конфігурація CLI міграцій і сиду. Читається і перевіряється схемою Zod при старті.
import { z } from "zod";

/**
 * ТЗ: сід детермінований — при кожному запуску ті самі дані. Тому якір сиду обов'язковий, щойно сід запускається;
 * без нього дані рахувались би від годинника, тобто щоразу інші (регресія). Для SEED_MODE=skip якір не потрібен.
 */
const Env = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    SEED_MODE: z.enum(["if-empty", "reset", "skip"]),
    /** Фіксований якір сиду (ISO 8601 зі зміщенням), від нього рахуються дати броней сиду. */
    SEED_ANCHOR: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((v) => v.SEED_MODE === "skip" || v.SEED_ANCHOR !== undefined, {
    path: ["SEED_ANCHOR"],
    message: "обов'язковий, коли SEED_MODE ≠ skip (детермінований сід)",
  });
export type DbCliConfig = z.infer<typeof Env>;

export const loadDbCliConfig = (env: Record<string, string | undefined> = process.env): DbCliConfig => {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Некоректна конфігурація: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return parsed.data;
};
