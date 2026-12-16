// Запис уведомлення в журнал. Унікальний dedupe_key — кожне уведомлення рівно один раз.
import type { JobData } from "@rental/contracts";
import type { Db } from "../client.ts";
import { notifications } from "../schema.ts";

export const deliverNotification = async (db: Db, data: JobData<"notification.deliver">, now: Date): Promise<boolean> => {
  const inserted = await db
    .insert(notifications)
    .values({
      userId: data.userId, kind: data.kind, bookingId: data.bookingId, offerId: data.offerId,
      amountMinor: data.money?.amountMinor ?? null, currency: data.money?.currency ?? null,
      dedupeKey: data.dedupeKey, requestId: data.requestId, createdAt: now,
    })
    .onConflictDoNothing({ target: notifications.dedupeKey })
    .returning({ id: notifications.id });
  return inserted.length > 0;
};
