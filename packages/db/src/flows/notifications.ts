// Уведомлення: outbox у транзакції потоку + доставка в журнал рівно один раз.
import type { JobData } from "@rental/contracts";
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import type { Db, Tx } from "../client.ts";
import { notificationOutbox, notifications } from "../schema.ts";
import type { Effects, FlowContext } from "./context.ts";

/** Записати уведомлення потоку в outbox у тій самій транзакції, що й зміну стану. */
export const recordOutbox = async (tx: Tx, ctx: FlowContext, effects: Effects): Promise<void> => {
  if (effects.notifications.length === 0) return;
  await tx
    .insert(notificationOutbox)
    .values(effects.notifications.map(({ dedupeKey, ...payload }) => ({ dedupeKey, payload, requestId: ctx.requestId, createdAt: ctx.now })))
    .onConflictDoNothing();
};

/**
 * Доставка: запис у журнал і позначка в outbox — одна транзакція.
 * Повтор (задача BullMQ і відновлення з outbox) безпечний: унікальний dedupe_key.
 */
export const deliverNotification = async (db: Db, data: JobData<"notification.deliver">, now: Date): Promise<boolean> =>
  db.transaction(async (tx) => {
    const inserted = await tx
      .insert(notifications)
      .values({
        userId: data.userId, kind: data.kind, bookingId: data.bookingId, offerId: data.offerId,
        amountMinor: data.money?.amountMinor ?? null, currency: data.money?.currency ?? null,
        dedupeKey: data.dedupeKey, requestId: data.requestId, createdAt: now,
      })
      .onConflictDoNothing({ target: notifications.dedupeKey })
      .returning({ id: notifications.id });
    await tx.update(notificationOutbox).set({ deliveredAt: now }).where(and(eq(notificationOutbox.dedupeKey, data.dedupeKey), isNull(notificationOutbox.deliveredAt)));
    return inserted.length > 0;
  });

/** Недоставлені уведомлення, старші за `olderThan` — для відновлення воркером. */
export const pendingOutbox = async (db: Db, olderThan: Date, limit: number): Promise<JobData<"notification.deliver">[]> => {
  const rows = await db
    .select()
    .from(notificationOutbox)
    .where(and(isNull(notificationOutbox.deliveredAt), lt(notificationOutbox.createdAt, olderThan)))
    .orderBy(asc(notificationOutbox.createdAt))
    .limit(limit);
  return rows.map((r) => ({ dedupeKey: r.dedupeKey, ...r.payload, requestId: r.requestId }));
};
