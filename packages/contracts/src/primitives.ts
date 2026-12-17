// Базові типи, спільні для всіх контрактів.
import { z } from "zod";

/** Валюта пункту. Гроші — лише цілі мінорні одиниці (копійки / гроші). */
export const Currency = z.enum(["UAH", "PLN"]);
export type Currency = z.infer<typeof Currency>;

/** Сума в мінорних одиницях: ціле, невід'ємне, безпечне для JS число. */
export const MinorUnits = z.int().nonnegative();

export const Money = z.object({ amountMinor: MinorUnits, currency: Currency }).strict();
export type Money = z.infer<typeof Money>;

/** Момент часу — ISO 8601 з явним зміщенням (у базі — timestamptz). */
export const Instant = z.iso.datetime({ offset: true });

/** Календарна дата в часовому поясі пункту. */
export const LocalDate = z.iso.date();

export const TimeZone = z.enum(["Europe/Kyiv", "Europe/Warsaw"]);
export type TimeZone = z.infer<typeof TimeZone>;

export const Id = z.uuid();

/** Ключ ідемпотентності: повтор запиту з тим самим ключем повертає той самий результат. */
export const IdempotencyKey = z.uuid();

export const Category = z.enum(["tents", "boats", "bikes", "camping", "water-safety"]);
export type Category = z.infer<typeof Category>;

export const Role = z.enum(["client", "staff"]);
export type Role = z.infer<typeof Role>;

/** Коди помилок полів. Web показує текст за кодом, довільних рядків немає. */
export const FieldErrorCode = z.enum([
  "required",
  "invalid",
  "too-short",
  "too-long",
  "too-small",
  "too-big",
  "interval-order",
]);
export type FieldErrorCode = z.infer<typeof FieldErrorCode>;

/** Інтервал [startsAt, endsAt): кінець строго після початку. */
export const Interval = z
  .object({ startsAt: Instant, endsAt: Instant })
  .strict()
  .refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt), {
    path: ["endsAt"],
    message: FieldErrorCode.enum["interval-order"],
  });
export type Interval = z.infer<typeof Interval>;

/**
 * Місцевий час пункту `YYYY-MM-DDTHH:mm` — так його вводить і бачить клієнт.
 * Перевід у момент (і назад) робить лише модуль zoned-time у domain (на боці API).
 */
export const LocalDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  .refine((v) => {
    const d = new Date(`${v}:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, { message: FieldErrorCode.enum.invalid });

/**
 * Найдовший інтервал оренди. Без межі публічний розрахунок ціни (подобово) на інтервал у тисячі років
 * займав би процес надовго — це відмова в обслуговуванні одним запитом.
 */
export const MAX_RENTAL_DAYS = 90;

const localMs = (v: string) => Date.parse(`${v}:00Z`);

/** Інтервал у місцевому часі пункту: кінець строго після початку (формат однаковий, тож порівняння рядків коректне). */
export const LocalInterval = z
  .object({ startsAt: LocalDateTime, endsAt: LocalDateTime })
  .strict()
  .refine((v) => v.endsAt > v.startsAt, { path: ["endsAt"], message: FieldErrorCode.enum["interval-order"] })
  // Межа за настінним часом пункту; доба переходу часу на годину коротша чи довша — на межу це не впливає.
  .refine((v) => localMs(v.endsAt) - localMs(v.startsAt) <= MAX_RENTAL_DAYS * 86_400_000, {
    path: ["endsAt"],
    message: FieldErrorCode.enum["too-big"],
  });
export type LocalInterval = z.infer<typeof LocalInterval>;

/** Моменти броні в місцевому часі пункту — для показу без конвертації на клієнті. */
export const LocalTimes = z.object({ startsAt: LocalDateTime, endsAt: LocalDateTime, timeZone: TimeZone }).strict();
export type LocalTimes = z.infer<typeof LocalTimes>;

/** Що бронюємо: модель або комплект. Конкретну одиницю призначає система. */
export const BookingTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("model"), modelId: Id }).strict(),
  z.object({ kind: z.literal("kit"), kitId: Id }).strict(),
]);
export type BookingTarget = z.infer<typeof BookingTarget>;
