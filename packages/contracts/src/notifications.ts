// Журнал уведомлень. Текст будує web за `kind`; кожне уведомлення — рівно один раз.
import { z } from "zod";
import { Id, Instant, LocalDateTime, Money, TimeZone } from "./primitives.ts";

export const NotificationKind = z.enum([
  "booking-created",
  "booking-confirmed",
  "booking-cancelled",
  "booking-auto-cancelled",
  "booking-no-show",
  "booking-issued",
  "booking-returned",
  "booking-reassigned",
  "booking-at-risk",
  "waitlist-offer",
  "waitlist-offer-expired",
]);
export type NotificationKind = z.infer<typeof NotificationKind>;

export const Notification = z
  .object({
    id: Id,
    kind: NotificationKind,
    bookingId: Id.nullable(),
    offerId: Id.nullable(),
    money: Money.nullable(),
    createdAt: Instant,
    /** Час у поясі пункту броні чи пропозиції. */
    createdAtLocal: LocalDateTime,
    timeZone: TimeZone,
  })
  .strict();
export type Notification = z.infer<typeof Notification>;

export const NotificationsResponse = z.object({ items: z.array(Notification) }).strict();
export type NotificationsResponse = z.infer<typeof NotificationsResponse>;
