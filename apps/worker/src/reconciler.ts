// Звірка з PostgreSQL — джерелом правди. Виконує все, що вже мало статися, незалежно від Redis:
// після простою воркера чи FLUSHALL кожна дія виконується рівно один раз (умовні переходи в потоках).
import {
  autoCancelUnconfirmed, deliverNotification, dueAtRisk, restoreAtRisk, dueAutoCancel, dueNoShow, dueOfferExpiry, expireOffer, handleOverdue,
  lapseWaitlistEntries, markNoShow, offerReleased, overdueIssued, pendingOutbox, purgeStale, safeErrorFields, waitedModels,
} from "@rental/db";
import { type HandlerDeps, applyEffects, ctxOf } from "./handlers.ts";
import { SYSTEM_REQUEST_ID, withRequestId } from "./logger.ts";

export interface ReconcileOptions {
  batch: number;
  outboxGraceSeconds: number;
}

export interface ReconcileReport {
  autoCancelled: number;
  noShow: number;
  offersExpired: number;
  overdueChecked: number;
  notificationsDelivered: number;
  atRiskRestored: number;
  waitlistLapsed: number;
  purged: number;
}

/**
 * Кожен запис — окремо: помилка одного логуються (error, видно оператору) і не зупиняє решту прохода
 * (регресія: перший «зламаний» запис обривав прохід, і все після нього не виконувалось ніколи).
 */
const each = async <T>(deps: HandlerDeps, kind: string, items: readonly T[], idOf: (item: T) => string, run: (item: T) => Promise<void>) => {
  for (const item of items) {
    try {
      await run(item);
    } catch (err) {
      deps.logger.error({ kind, id: idOf(item), err: safeErrorFields(err) }, "reconcile item failed");
    }
  }
};

export const reconcileOnce = async (deps: HandlerDeps, opts: ReconcileOptions): Promise<ReconcileReport> => {
  const report: ReconcileReport = { autoCancelled: 0, noShow: 0, offersExpired: 0, overdueChecked: 0, notificationsDelivered: 0, atRiskRestored: 0, waitlistLapsed: 0, purged: 0 };
  const now = () => deps.clock.now();

  // Дія виконується з requestId, яким було створено сутність, — щоб її можна було простежити.
  await each(deps, "auto-cancel", await dueAutoCancel(deps.db, now(), opts.batch), (b) => b.id, (b) =>
    withRequestId(b.requestId, async () => {
      const e = await autoCancelUnconfirmed(ctxOf(deps, b.requestId), b.id);
      if (e.notifications.length) {
        report.autoCancelled += 1;
        deps.logger.info({ bookingId: b.id }, "booking auto-cancelled (unconfirmed)");
      }
      await applyEffects(deps, e, b.requestId);
    })
  );
  await each(deps, "no-show", await dueNoShow(deps.db, now(), opts.batch), (b) => b.id, (b) =>
    withRequestId(b.requestId, async () => {
      const e = await markNoShow(ctxOf(deps, b.requestId), b.id);
      if (e.notifications.length) {
        report.noShow += 1;
        deps.logger.info({ bookingId: b.id }, "booking marked no-show");
      }
      await applyEffects(deps, e, b.requestId);
    })
  );
  await each(deps, "offer-expiry", await dueOfferExpiry(deps.db, now(), opts.batch), (o) => o.id, (o) =>
    withRequestId(o.requestId, async () => {
      const e = await expireOffer(ctxOf(deps, o.requestId), o.id);
      if (e.notifications.length) {
        report.offersExpired += 1;
        deps.logger.info({ offerId: o.id }, "waitlist offer expired");
      }
      await applyEffects(deps, e, o.requestId);
    })
  );
  await each(deps, "overdue", await overdueIssued(deps.db, now(), opts.batch), (b) => b.id, (b) =>
    withRequestId(b.requestId, async () => {
      report.overdueChecked += 1;
      await applyEffects(deps, await handleOverdue(ctxOf(deps, b.requestId), b.id), b.requestId);
    })
  );
  // Броні «під загрозою» — раніше за чергу: прийнята бронь має пріоритет над листом очікування.
  await each(deps, "at-risk", await dueAtRisk(deps.db, now(), opts.batch), (b) => b.id, (b) =>
    withRequestId(b.requestId, async () => {
      const e = await restoreAtRisk(ctxOf(deps, b.requestId), b.id);
      if (e.notifications.length) {
        report.atRiskRestored += 1;
        deps.logger.info({ bookingId: b.id }, "at-risk booking got a unit again");
      }
      await applyEffects(deps, e, b.requestId);
    })
  );
  // Записи черги, інтервал яких почався, — кінцевий стан (місце їм уже не запропонують).
  await each(deps, "waitlist-lapse", [null], () => "batch", () =>
    withRequestId(SYSTEM_REQUEST_ID, async () => {
      const lapsed = await lapseWaitlistEntries(ctxOf(deps, SYSTEM_REQUEST_ID), opts.batch);
      report.waitlistLapsed += lapsed.length;
      if (lapsed.length) deps.logger.info({ entries: lapsed.length }, "waitlist entries lapsed");
    }),
  );
  // Місця для черги: пропозиція могла загубитись разом із задачею в Redis.
  await each(deps, "waitlist", await waitedModels(deps.db, now()), (pair) => `${pair.locationId}:${pair.modelId}`, (pair) =>
    withRequestId(SYSTEM_REQUEST_ID, async () =>
      applyEffects(deps, await offerReleased(ctxOf(deps, SYSTEM_REQUEST_ID), pair.locationId, pair.modelId), SYSTEM_REQUEST_ID),
    )
  );
  const graceEdge = new Date(now().getTime() - opts.outboxGraceSeconds * 1_000);
  await each(deps, "outbox", await pendingOutbox(deps.db, graceEdge, opts.batch), (n) => n.dedupeKey, (n) =>
    withRequestId(n.requestId, async () => {
      if (await deliverNotification(deps.db, n, now())) {
        report.notificationsDelivered += 1;
        deps.logger.info({ kind: n.kind, bookingId: n.bookingId }, "notification delivered from outbox");
      }
    })
  );
  // Прострочені сесії й давно доставлений outbox — щоб таблиці не росли без меж.
  await each(deps, "purge", [null], () => "batch", async () => {
    const gone = await purgeStale(deps.db, now(), opts.batch);
    report.purged += gone.sessions + gone.outbox;
  });
  return report;
};
