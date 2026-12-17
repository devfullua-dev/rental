// Уведомлення: outbox у транзакції потоку + доставка в журнал рівно один раз.
import type { JobData } from "@rental/contracts";
import { createHash } from "node:crypto";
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
 * id уведомлення виводиться з dedupe_key (UUIDv8 з SHA-256): одне й те саме уведомлення має той самий id
 * у сиді, воркері й при повторній доставці. Так сід дає ті самі дані при кожному запуску (ТЗ), а не випадкові id бази.
 */
export const notificationId = (dedupeKey: string): string => {
  const h = createHash("sha256").update(`rental:notification:${dedupeKey}`).digest().subarray(0, 16);
  h[6] = (h[6]! & 0x0f) | 0x80; // версія 8 (власна схема, RFC 9562)
  h[8] = (h[8]! & 0x3f) | 0x80; // варіант RFC
  const x = h.toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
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
        id: notificationId(data.dedupeKey), userId: data.userId, kind: data.kind, bookingId: data.bookingId, offerId: data.offerId,
        amountMinor: data.money?.amountMinor ?? null, currency: data.money?.currency ?? null,
        dedupeKey: data.dedupeKey, requestId: data.requestId, createdAt: now,
      })
      // Без цільового індексу: id виводиться з dedupe_key, тож повтор конфліктує і за id, і за dedupe_key.
      // ON CONFLICT (dedupe_key) не покрив би конфлікт за первинним ключем при паралельній доставці.
      .onConflictDoNothing()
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
