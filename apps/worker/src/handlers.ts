// Виконання задач каталогу. Дані перевіряються схемою при виконанні; кожна задача ідемпотентна:
// потоки змінюють стан лише умовно, а уведомлення мають унікальний dedupe_key.
import { type JobName, JobName as JobNameSchema, parseJobData } from "@rental/contracts";
import {
  type Db, type Effects, type FlowContext, autoCancelUnconfirmed, deliverNotification, expireOffer, markNoShow, offerReleased,
} from "@rental/db";
import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import type { Clock } from "./clock/clock.ts";

export interface HandlerDeps {
  db: Db;
  clock: Clock;
  logger: Logger;
}

const ctxOf = (deps: HandlerDeps, requestId: string): FlowContext => ({ db: deps.db, now: deps.clock.now(), requestId, newId: randomUUID });

/**
 * Ефекти потоку у воркері: уведомлення доставляються одразу в журнал, звільнені місця одразу
 * пропонуються черзі. Нових задач воркер не ставить (це робить лише api): відкладені дії
 * (наприклад, спливання пропозиції) виконує звірка з PostgreSQL.
 */
export const applyEffects = async (deps: HandlerDeps, effects: Effects, requestId: string): Promise<void> => {
  for (const n of effects.notifications) await deliverNotification(deps.db, { ...n, requestId }, deps.clock.now());
  for (const r of effects.released) {
    await applyEffects(deps, await offerReleased(ctxOf(deps, requestId), r.locationId, r.modelId), requestId);
  }
};

export const runJob = async (deps: HandlerDeps, rawName: string, rawData: unknown): Promise<void> => {
  const name: JobName = JobNameSchema.parse(rawName);
  switch (name) {
    case "booking.expire-unconfirmed": {
      const d = parseJobData(name, rawData);
      return applyEffects(deps, await autoCancelUnconfirmed(ctxOf(deps, d.requestId), d.bookingId), d.requestId);
    }
    case "booking.mark-no-show": {
      const d = parseJobData(name, rawData);
      return applyEffects(deps, await markNoShow(ctxOf(deps, d.requestId), d.bookingId), d.requestId);
    }
    case "waitlist.expire-offer": {
      const d = parseJobData(name, rawData);
      return applyEffects(deps, await expireOffer(ctxOf(deps, d.requestId), d.offerId), d.requestId);
    }
    case "waitlist.offer-released": {
      const d = parseJobData(name, rawData);
      return applyEffects(deps, await offerReleased(ctxOf(deps, d.requestId), d.locationId, d.modelId), d.requestId);
    }
    case "notification.deliver": {
      const d = parseJobData(name, rawData);
      await deliverNotification(deps.db, d, deps.clock.now());
      return;
    }
  }
};

export { ctxOf };
