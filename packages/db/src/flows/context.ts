// Спільне для потоків: контекст (час сервера, requestId), помилки з каталогу, побічні ефекти.
import type { CreateBookingRequest, Interval, JobData, JoinWaitlistRequest, MissingPart, NotificationKind, ProblemSlug, QuoteRequest } from "@rental/contracts";
import type { Db } from "../client.ts";

export interface FlowContext {
  db: Db;
  /** Час сервера; потоки не читають годинник самі. */
  now: Date;
  requestId: string;
  /** Генератор id: випадковий у застосунку, детермінований у сіді. */
  newId: () => string;
}

export class FlowError extends Error {
  readonly slug: ProblemSlug;
  readonly missing: MissingPart[] | undefined;
  constructor(slug: ProblemSlug, missing?: MissingPart[]) {
    super(slug);
    this.name = "FlowError";
    this.slug = slug;
    this.missing = missing;
  }
}

export type ScheduledJobName = "booking.expire-unconfirmed" | "booking.mark-no-show" | "booking.handle-overdue" | "waitlist.expire-offer";

export interface ScheduledJob {
  name: ScheduledJobName;
  /** Сутність, від якої детерміновано будується id задачі. */
  key: string;
  data: Omit<JobData<ScheduledJobName>, "requestId">;
  runAt: Date;
}

export type NotificationEffect = Omit<JobData<"notification.deliver">, "requestId"> & { kind: NotificationKind };

/** Що зробити після коміту транзакції: уведомлення, задачі, звільнені місця, теги кешу. */
export interface Effects {
  notifications: NotificationEffect[];
  jobs: ScheduledJob[];
  released: { locationId: string; modelId: string }[];
  invalidate: string[];
}

export const noEffects = (): Effects => ({ notifications: [], jobs: [], released: [], invalidate: [] });

/** Теги кешу, які змінює зміна доступності моделі в пункті. */
export const availabilityTags = (locationId: string, modelIds: readonly string[]): string[] => [
  "catalog",
  ...modelIds.map((m) => `availability:${m}:${locationId}`),
];

/** Теги кешу api (база каталогу й модель): їх змінює лише ремонт — кількість справних одиниць. */
export const API_CACHE_TAG = /^(catalog-base|model:)/;
export const apiCatalogTags = (modelId: string): string[] => ["catalog-base", `model:${modelId}`];

/** Код помилки PostgreSQL (drizzle загортає помилку pg у cause). */
export const pgCode = (err: unknown): string | undefined => {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.cause?.code ?? e?.code;
};

/** Ім'я порушеного обмеження PostgreSQL (з помилки драйвера чи обгортки Drizzle). */
export const pgConstraint = (err: unknown): string | undefined => {
  const e = err as { constraint?: string; cause?: { constraint?: string } } | null;
  return e?.cause?.constraint ?? e?.constraint;
};

export const isPgConflict = (err: unknown): boolean => ["23P01", "40001", "40P01"].includes(pgCode(err) ?? "");

/**
 * Пауза перед наступною спробою: експоненційна з випадковим зсувом, щоб конкуренти не зіткнулись знову
 * в ту саму мить (регресія: повтори йшли без паузи й на високій конкуренції марно вичерпувались). Не більше 200 мс.
 */
export const retryDelayMs = (attempt: number, random: () => number = Math.random): number => {
  const base = Math.min(200, 10 * 2 ** (attempt - 1));
  return Math.round(base / 2 + random() * (base / 2));
};

/** Повтор транзакції при конфлікті утримань чи серіалізації: інваріант перевіряє база в момент фіксації. */
export const withConflictRetry = async <T>(attempts: number, fn: (attempt: number) => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (!isPgConflict(err)) throw err;
      // Спроби вичерпано: явна помилка з каталогу, а не 500. Перетин утримань — місць немає;
      // серіалізація чи взаємне блокування — тимчасова відмова, запит можна повторити.
      if (attempt >= attempts) throw new FlowError(pgCode(err) === "23P01" ? "unit-unavailable" : "service-unavailable");
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs(attempt)));
    }
  }
};

/**
 * Команди потоків: як запити API, але з інтервалом у моментах (ISO з зміщенням).
 * Перевід місцевого часу пункту в моменти робить api через domain/zoned-time.
 */
export type WithInstants<T extends { interval: unknown }> = Omit<T, "interval"> & { interval: Interval };
export type CreateBookingCommand = WithInstants<CreateBookingRequest>;
export type JoinWaitlistCommand = WithInstants<JoinWaitlistRequest>;
export type QuoteCommand = WithInstants<QuoteRequest>;
