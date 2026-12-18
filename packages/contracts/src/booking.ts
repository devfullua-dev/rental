// Бронювання, підтвердження, відміна з розрахунком утримання.
import { z } from "zod";
import { BookingTarget, Currency, Id, IdempotencyKey, Instant, Interval, LocalInterval, LocalTimes, MinorUnits } from "./primitives.ts";
import { Quote } from "./quote.ts";

export const BookingStatus = z.enum(["created", "confirmed", "issued", "returned", "cancelled", "no-show"]);
export type BookingStatus = z.infer<typeof BookingStatus>;

/** Причина відміни: клієнтом чи автоматично (не підтверджено за 2 години). */
export const CancelReason = z.enum(["client", "unconfirmed"]);
export type CancelReason = z.infer<typeof CancelReason>;

export const Contact = z
  .object({
    name: z.string().trim().min(1).max(100),
    phone: z.string().trim().min(1).regex(/^\+?[0-9][0-9 ()-]{5,18}[0-9]$/),
    email: z.email().max(254),
  })
  .strict();
export type Contact = z.infer<typeof Contact>;

export const CreateBookingRequest = z
  .object({ idempotencyKey: IdempotencyKey, locationId: Id, target: BookingTarget, interval: LocalInterval, contact: Contact })
  .strict();
export type CreateBookingRequest = z.infer<typeof CreateBookingRequest>;

export const BookingItem = z.object({ modelId: Id, unitId: Id, inventoryNumber: z.string() }).strict();
export type BookingItem = z.infer<typeof BookingItem>;

export const PenaltyKind = z.enum(["late-return", "damage", "loss", "cleaning"]);
export type PenaltyKind = z.infer<typeof PenaltyKind>;

export const Penalty = z.object({ id: Id, kind: PenaltyKind, amountMinor: MinorUnits, createdAt: Instant }).strict();
export type Penalty = z.infer<typeof Penalty>;

/** Розрахунок застави: утримана при видачі, повернута при прийомі мінус штрафи. */
export const DepositSettlement = z
  .object({
    currency: Currency,
    heldMinor: MinorUnits,
    penaltiesMinor: MinorUnits,
    refundMinor: MinorUnits,
    /** Штрафи понад заставу, які клієнт доплачує. */
    outstandingMinor: MinorUnits,
  })
  .strict();
export type DepositSettlement = z.infer<typeof DepositSettlement>;

export const Booking = z
  .object({
    id: Id,
    status: BookingStatus,
    /** «Під загрозою»: одиницю не вдалося переназначити. */
    atRisk: z.boolean(),
    cancelReason: CancelReason.nullable(),
    locationId: Id,
    target: BookingTarget,
    targetName: z.string(),
    interval: Interval,
    local: LocalTimes,
    /** Ціна, зафіксована при бронюванні. */
    quote: Quote,
    /** Утримані одиниці. Порожньо лише «під загрозою»: одиницю зняли (ремонт, пізнє повернення), а нової ще немає. */
    items: z.array(BookingItem),
    contact: Contact,
    createdAt: Instant,
    confirmBy: Instant,
    issuedAt: Instant.nullable(),
    returnedAt: Instant.nullable(),
    retainedMinor: MinorUnits.nullable(),
    penalties: z.array(Penalty),
    deposit: DepositSettlement.nullable(),
  })
  .strict()
  .refine((b) => b.atRisk || b.items.length > 0, { path: ["items"], message: "Booking without units must be at risk" });
export type Booking = z.infer<typeof Booking>;

export const BookingResponse = z.object({ booking: Booking }).strict();
export type BookingResponse = z.infer<typeof BookingResponse>;

export const BookingIdParams = z.object({ id: Id }).strict();
export type BookingIdParams = z.infer<typeof BookingIdParams>;

/** Відміна: понад 48 год до початку — безкоштовно, пізніше — утримується перша доба. */
export const CancellationQuote = z
  .object({ bookingId: Id, free: z.boolean(), currency: Currency, retainedMinor: MinorUnits })
  .strict();
export type CancellationQuote = z.infer<typeof CancellationQuote>;

/** Дії над бронею з форм (працюють без JS): id у тілі запиту. */
export const BookingActionRequest = z.object({ bookingId: Id }).strict();
export type BookingActionRequest = z.infer<typeof BookingActionRequest>;

export const CancelBookingRequest = BookingActionRequest;
export type CancelBookingRequest = z.infer<typeof CancelBookingRequest>;
