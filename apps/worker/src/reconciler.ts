// Звірка з PostgreSQL — джерелом правди. Виконує все, що вже мало статися, незалежно від Redis:
// після простою воркера чи FLUSHALL кожна дія виконується рівно один раз (умовні переходи в потоках).
import {
  autoCancelUnconfirmed, deliverNotification, dueAutoCancel, dueNoShow, dueOfferExpiry, expireOffer, handleOverdue,
  markNoShow, offerReleased, overdueIssued, pendingOutbox, waitedModels,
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
}

export const reconcileOnce = async (deps: HandlerDeps, opts: ReconcileOptions): Promise<ReconcileReport> => {
  const report: ReconcileReport = { autoCancelled: 0, noShow: 0, offersExpired: 0, overdueChecked: 0, notificationsDelivered: 0 };
  const now = () => deps.clock.now();

  // Дія виконується з requestId, яким було створено сутність, — щоб її можна було простежити.
  for (const b of await dueAutoCancel(deps.db, now(), opts.batch)) {
    await withRequestId(b.requestId, async () => {
      const e = await autoCancelUnconfirmed(ctxOf(deps, b.requestId), b.id);
      if (e.notifications.length) {
        report.autoCancelled += 1;
        deps.logger.info({ bookingId: b.id }, "booking auto-cancelled (unconfirmed)");
      }
      await applyEffects(deps, e, b.requestId);
    });
  }
  for (const b of await dueNoShow(deps.db, now(), opts.batch)) {
    await withRequestId(b.requestId, async () => {
      const e = await markNoShow(ctxOf(deps, b.requestId), b.id);
      if (e.notifications.length) {
        report.noShow += 1;
        deps.logger.info({ bookingId: b.id }, "booking marked no-show");
      }
      await applyEffects(deps, e, b.requestId);
    });
  }
  for (const o of await dueOfferExpiry(deps.db, now(), opts.batch)) {
    await withRequestId(o.requestId, async () => {
      const e = await expireOffer(ctxOf(deps, o.requestId), o.id);
      if (e.notifications.length) {
        report.offersExpired += 1;
        deps.logger.info({ offerId: o.id }, "waitlist offer expired");
      }
      await applyEffects(deps, e, o.requestId);
    });
  }
  for (const b of await overdueIssued(deps.db, now(), opts.batch)) {
    await withRequestId(b.requestId, async () => {
      report.overdueChecked += 1;
      await applyEffects(deps, await handleOverdue(ctxOf(deps, b.requestId), b.id), b.requestId);
    });
  }
  // Місця для черги: пропозиція могла загубитись разом із задачею в Redis.
  for (const pair of await waitedModels(deps.db, now())) {
    await withRequestId(SYSTEM_REQUEST_ID, async () =>
      applyEffects(deps, await offerReleased(ctxOf(deps, SYSTEM_REQUEST_ID), pair.locationId, pair.modelId), SYSTEM_REQUEST_ID),
    );
  }
  const graceEdge = new Date(now().getTime() - opts.outboxGraceSeconds * 1_000);
  for (const n of await pendingOutbox(deps.db, graceEdge, opts.batch)) {
    await withRequestId(n.requestId, async () => {
      if (await deliverNotification(deps.db, n, now())) {
        report.notificationsDelivered += 1;
        deps.logger.info({ kind: n.kind, bookingId: n.bookingId }, "notification delivered from outbox");
      }
    });
  }
  return report;
};
