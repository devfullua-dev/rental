// Фільтри каталогу з URL.
import { CatalogQuery } from "@rental/contracts";
import { type FieldErrorMap, fieldErrorMap } from "./form-data.ts";

/**
 * Некоректне поле показує помилку, але не скидає решту фільтрів: відкидаються лише поля з помилками
 * (дати — парою, бо їх перевіряють разом).
 */
export const validFilters = (values: Record<string, string>): { query: CatalogQuery; errors: FieldErrorMap } => {
  const parsed = CatalogQuery.safeParse(values);
  if (parsed.success) return { query: parsed.data, errors: {} };
  const errors = fieldErrorMap(parsed.error);
  const dropDates = "from" in errors || "to" in errors || "" in errors;
  const kept = Object.fromEntries(Object.entries(values).filter(([k]) => !(k in errors) && !(dropDates && (k === "from" || k === "to"))));
  const retry = CatalogQuery.safeParse(kept);
  return { query: retry.success ? retry.data : {}, errors };
};
