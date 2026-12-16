// Конфігурація CLI міграцій і сиду. Читається і перевіряється схемою Zod при старті.
import { z } from "zod";

const Env = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SEED_MODE: z.enum(["if-empty", "reset", "skip"]),
  /** Необов'язковий фіксований якір сиду (ISO): повністю однакові дані при кожному запуску. */
  SEED_ANCHOR: z.iso.datetime({ offset: true }).optional(),
});
export type DbCliConfig = z.infer<typeof Env>;

export const loadDbCliConfig = (): DbCliConfig => {
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Некоректна конфігурація: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return parsed.data;
};
