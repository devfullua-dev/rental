// Каталог фонових задач BullMQ. Ставить лише api (один модуль), виконує лише worker.
// Дані перевіряються схемою і при постановці, і при виконанні.
import { z } from "zod";
import { Id, Money } from "./primitives.ts";
import { NotificationKind } from "./notifications.ts";

export const QUEUE_NAME = "rental-jobs";

/** requestId породжувального запиту — для трасування броні до уведомлення. */
const RequestId = z.string().min(1).max(128);

export const JOBS = {
  /** Відміна броні, не підтвердженої за 2 години. */
  "booking.expire-unconfirmed": z.object({ bookingId: Id, requestId: RequestId }).strict(),
  /** «Не прийшов» через 3 години після початку. */
  "booking.mark-no-show": z.object({ bookingId: Id, requestId: RequestId }).strict(),
  /**
   * Кінець виданої броні: якщо спорядження ще не повернули, одразу підмінити одиницю наступних броней
   * або позначити їх «під загрозою». Подальші зсуви, поки повернення триває, підхоплює звірка воркера.
   */
  "booking.handle-overdue": z.object({ bookingId: Id, requestId: RequestId }).strict(),
  /** Пропозиція з листа очікування спливла (30 хвилин). */
  "waitlist.expire-offer": z.object({ offerId: Id, requestId: RequestId }).strict(),
  /** Звільнилось місце — запропонувати першому підходящому в черзі. */
  "waitlist.offer-released": z.object({ locationId: Id, modelId: Id, requestId: RequestId }).strict(),
  /** Запис уведомлення в журнал; dedupeKey гарантує «рівно один раз». */
  "notification.deliver": z
    .object({
      dedupeKey: z.string().min(1).max(200),
      userId: Id,
      kind: NotificationKind,
      bookingId: Id.nullable(),
      offerId: Id.nullable(),
      money: Money.nullable(),
      requestId: RequestId,
    })
    .strict(),
} as const;

export type JobName = keyof typeof JOBS;
export const JobName = z.enum(Object.keys(JOBS) as [JobName, ...JobName[]]);
export type JobData<N extends JobName> = z.infer<(typeof JOBS)[N]>;

export const parseJobData = <N extends JobName>(name: N, data: unknown): JobData<N> =>
  JOBS[name].parse(data) as JobData<N>;

/**
 * Детермінований id задачі: повторна постановка тієї самої дії не створює дубля в черзі.
 * BullMQ не дозволяє «:» у власних id, тому роздільник — «__».
 */
export const jobId = (name: JobName, key: string): string => {
  if (!/^[A-Za-z0-9._-]+$/.test(key)) throw new Error(`jobId: недопустимий ключ «${key}»`);
  return `${name}__${key}`;
};
