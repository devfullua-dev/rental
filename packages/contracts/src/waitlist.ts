// Лист очікування: черга на інтервал і пропозиції на 30 хвилин.
import { z } from "zod";
import { BookingTarget, Id, IdempotencyKey, Instant, Interval, LocalInterval, LocalTimes } from "./primitives.ts";
import { Booking, Contact } from "./booking.ts";

export const OFFER_TTL_MINUTES = 30;

export const WaitlistStatus = z.enum(["waiting", "offered", "booked", "cancelled"]);
export const OfferStatus = z.enum(["pending", "accepted", "declined", "expired"]);

export const JoinWaitlistRequest = z
  .object({ idempotencyKey: IdempotencyKey, locationId: Id, target: BookingTarget, interval: LocalInterval, contact: Contact })
  .strict();
export type JoinWaitlistRequest = z.infer<typeof JoinWaitlistRequest>;

export const WaitlistEntry = z
  .object({
    id: Id,
    status: WaitlistStatus,
    locationId: Id,
    target: BookingTarget,
    targetName: z.string(),
    interval: Interval,
    local: LocalTimes,
    createdAt: Instant,
  })
  .strict();
export type WaitlistEntry = z.infer<typeof WaitlistEntry>;

export const WaitlistOffer = z
  .object({
    id: Id, entryId: Id, status: OfferStatus, offeredAt: Instant, expiresAt: Instant,
    /** Скільки секунд лишилось за годинником сервера — для таймера без годинника клієнта. */
    secondsLeft: z.int().nonnegative(),
  })
  .strict();
export type WaitlistOffer = z.infer<typeof WaitlistOffer>;

export const WaitlistEntryResponse = z.object({ entry: WaitlistEntry }).strict();

export const OfferDecisionRequest = z.object({ offerId: Id, idempotencyKey: IdempotencyKey }).strict();
export type OfferDecisionRequest = z.infer<typeof OfferDecisionRequest>;

/** «Мої броні»: броні клієнта та його записи в листі очікування з активною пропозицією. */
export const MyBookingsResponse = z
  .object({
    bookings: z.array(Booking),
    waitlist: z.array(z.object({ entry: WaitlistEntry, offer: WaitlistOffer.nullable() }).strict()),
  })
  .strict();
export type MyBookingsResponse = z.infer<typeof MyBookingsResponse>;
