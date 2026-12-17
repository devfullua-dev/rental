// Виконання задач каталогу. Дані перевіряються схемою при виконанні; кожна задача ідемпотентна:
// потоки змінюють стан лише умовно, а уведомлення мають унікальний dedupe_key.
import { type JobName, JobName as JobNameSchema, parseJobData } from "@rental/contracts";
import {
  type Db, type Effects, type FlowContext, atRiskBookingsFor, autoCancelUnconfirmed, deliverNotification, expireOffer, handleOverdue, restoreAtRisk, markNoShow, offerReleased,
} from "@rental/db";
import { UnrecoverableError } from "bullmq";
import { randomUUID } from "node:crypto";
import { ZodError } from "zod";
import type { Logger } from "pino";
import type { Clock } from "./clock/clock.ts";
import type { JobTimers } from "./job-timers.ts";

export interface HandlerDeps {
  db: Db;
  clock: Clock;
  logger: Logger;
  /** Таймери відкладених дій воркера. Без них (одиночні виклики в тестах) відкладені дії виконує лише звірка. */
  timers?: Pick<JobTimers, "schedule">;
}

const ctxOf = (deps: HandlerDeps, requestId: string): FlowContext => ({ db: deps.db, now: deps.clock.now(), requestId, newId: randomUUID });

/**
 * Ефекти потоку у воркері: уведомлення доставляються одразу в журнал, звільнені місця одразу
 * пропонуються черзі. Задач у BullMQ воркер не ставить (це робить лише api): відкладені дії
 * (наприклад, спливання пропозиції) — таймер у процесі, а страховка — звірка з PostgreSQL.
 */
export const applyEffects = async (deps: HandlerDeps, effects: Effects, requestId: string): Promise<void> => {
  for (const n of effects.notifications) await deliverNotification(deps.db, { ...n, requestId }, deps.clock.now());
  for (const job of effects.jobs) deps.timers?.schedule(job, requestId);
  const places = new Map(effects.released.map((r) => [`${r.locationId}:${r.modelId}`, r]));
  for (const r of places.values()) await offerReleasedPlace(deps, r.locationId, r.modelId, requestId);
};

/**
 * Звільнене місце: спершу — наявним броням «під загрозою» (вони вже прийняті), потім — листу очікування.
 * Регресія: бронь «під загрозою» не отримувала одиницю, навіть коли та звільнялась.
 */
export const offerReleasedPlace = async (deps: HandlerDeps, locationId: string, modelId: string, requestId: string): Promise<void> => {
  for (const b of await atRiskBookingsFor(deps.db, locationId, modelId, deps.clock.now())) {
    await applyEffects(deps, await restoreAtRisk(ctxOf(deps, requestId), b.id), requestId);
  }
  await applyEffects(deps, await offerReleased(ctxOf(deps, requestId), locationId, modelId), requestId);
};

/**
 * Невалідні ім'я чи дані задачі повтор не виправить: задача одразу остаточно падає (видно оператору як error),
 * а не крутиться 8 спроб. Регресія: ZodError повторювався з backoff, як тимчасовий збій.
 */
const parseOrFail = <T>(parse: () => T): T => {
  try {
    return parse();
  } catch (err) {
    if (err instanceof ZodError) throw new UnrecoverableError(`invalid job: ${err.issues.map((i) => i.path.join(".") || "name").join(", ")}`);
    throw err;
  }
};

export const runJob = async (deps: HandlerDeps, rawName: string, rawData: unknown): Promise<void> => {
  const name: JobName = parseOrFail(() => JobNameSchema.parse(rawName));
  switch (name) {
    case "booking.expire-unconfirmed": {
      const d = parseOrFail(() => parseJobData(name, rawData));
      return applyEffects(deps, await autoCancelUnconfirmed(ctxOf(deps, d.requestId), d.bookingId), d.requestId);
    }
    case "booking.mark-no-show": {
      const d = parseOrFail(() => parseJobData(name, rawData));
      return applyEffects(deps, await markNoShow(ctxOf(deps, d.requestId), d.bookingId), d.requestId);
    }
    case "booking.handle-overdue": {
      const d = parseOrFail(() => parseJobData(name, rawData));
      return applyEffects(deps, await handleOverdue(ctxOf(deps, d.requestId), d.bookingId), d.requestId);
    }
    case "waitlist.expire-offer": {
      const d = parseOrFail(() => parseJobData(name, rawData));
      return applyEffects(deps, await expireOffer(ctxOf(deps, d.requestId), d.offerId), d.requestId);
    }
    case "waitlist.offer-released": {
      const d = parseOrFail(() => parseJobData(name, rawData));
      return offerReleasedPlace(deps, d.locationId, d.modelId, d.requestId);
    }
    case "notification.deliver": {
      const d = parseOrFail(() => parseJobData(name, rawData));
      await deliverNotification(deps.db, d, deps.clock.now());
      return;
    }
  }
};

export { ctxOf };
