// Пункти, каталог, модель, тариф і календар доступності.
import { z } from "zod";
import { Category, Currency, FieldErrorCode, Id, LocalDate, MinorUnits, Money, TimeZone } from "./primitives.ts";

export const Location = z
  .object({ id: Id, name: z.string(), timeZone: TimeZone, currency: Currency })
  .strict();
export type Location = z.infer<typeof Location>;

/** Тариф моделі в пункті. Ціни — за добу в мінорних одиницях. */
export const Tariff = z
  .object({
    currency: Currency,
    day1: MinorUnits,
    days2to6: MinorUnits,
    days7plus: MinorUnits,
    /** Коефіцієнт вихідних у відсотках: 125 = ×1.25. Ціле, без плаваючої точки. */
    weekendPercent: z.int().min(100).max(500),
    deposit: MinorUnits,
    /** Штраф за кожну почату годину прострочення, не більше ціни доби за кожну прострочену добу. */
    lateFeePerHour: MinorUnits,
    /** Час обслуговування після повернення, хвилини. */
    maintenanceMinutes: z.int().nonnegative(),
  })
  .strict();
export type Tariff = z.infer<typeof Tariff>;

/** Фільтри каталогу (у URL). Дати — обидві або жодної, `to` не раніше `from`. */
export const CatalogQuery = z
  .object({
    locationId: Id.optional(),
    category: Category.optional(),
    from: LocalDate.optional(),
    to: LocalDate.optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    if ((q.from === undefined) !== (q.to === undefined)) {
      ctx.addIssue({ code: "custom", path: [q.from === undefined ? "from" : "to"], message: FieldErrorCode.enum.required });
    } else if (q.from !== undefined && q.to !== undefined && q.to < q.from) {
      ctx.addIssue({ code: "custom", path: ["to"], message: FieldErrorCode.enum["interval-order"] });
    }
  });
export type CatalogQuery = z.infer<typeof CatalogQuery>;

export const CatalogItem = z
  .object({
    modelId: Id,
    name: z.string(),
    category: Category,
    location: Location,
    priceFrom: Money,
    /** null — дати не вибрані. Інакше кількість одиниць, вільних на весь інтервал. */
    freeUnits: z.int().nonnegative().nullable(),
    totalUnits: z.int().nonnegative(),
  })
  .strict();
export type CatalogItem = z.infer<typeof CatalogItem>;

export const KitPart = z.object({ modelId: Id, modelName: z.string(), quantity: z.int().positive() }).strict();

export const KitSummary = z
  .object({
    id: Id,
    name: z.string(),
    /** Знижка комплекту у відсотках від суми частин. */
    discountPercent: z.int().min(0).max(100),
    parts: z.array(KitPart).min(1),
  })
  .strict();
export type KitSummary = z.infer<typeof KitSummary>;

export const CatalogResponse = z
  .object({ items: z.array(CatalogItem), locations: z.array(Location), kits: z.array(KitSummary) })
  .strict();
export type CatalogResponse = z.infer<typeof CatalogResponse>;

export const ModelOffer = z.object({ location: Location, tariff: Tariff, totalUnits: z.int().nonnegative() }).strict();

export const ModelDetail = z
  .object({
    id: Id,
    name: z.string(),
    category: Category,
    description: z.string(),
    offers: z.array(ModelOffer),
  })
  .strict();
export type ModelDetail = z.infer<typeof ModelDetail>;

export const ModelIdParams = z.object({ id: Id }).strict();

export const AVAILABILITY_DAYS = 60;

/** `from` не вказано — календар від сьогодні в поясі пункту за годинником сервера. */
export const AvailabilityQuery = z.object({ locationId: Id, from: LocalDate.optional() }).strict();
export type AvailabilityQuery = z.infer<typeof AvailabilityQuery>;

export const AvailabilityDay = z
  .object({ date: LocalDate, freeUnits: z.int().nonnegative(), totalUnits: z.int().nonnegative() })
  .strict();

/** Календар на 60 днів у часовому поясі пункту. */
export const AvailabilityResponse = z
  .object({ modelId: Id, location: Location, days: z.array(AvailabilityDay).length(AVAILABILITY_DAYS) })
  .strict();
export type AvailabilityResponse = z.infer<typeof AvailabilityResponse>;
