// Робоче місце співробітника пункту.
import { z } from "zod";
import { Booking, BookingStatus, DepositSettlement, PenaltyKind } from "./booking.ts";
import { Id, IdempotencyKey, Instant, LocalDate, LocalDateTime, MinorUnits, TimeZone } from "./primitives.ts";

export const DeskTodayResponse = z
  .object({
    date: LocalDate, timeZone: TimeZone, issues: z.array(Booking), returns: z.array(Booking),
    /** Кому можна виписати штраф: усі видані броні пункту та повернені сьогодні (пошкодження знаходять при прийомі). */
    fineable: z.array(Booking),
  })
  .strict();
export type DeskTodayResponse = z.infer<typeof DeskTodayResponse>;

export const IssueRequest = z.object({ bookingId: Id }).strict();
export type IssueRequest = z.infer<typeof IssueRequest>;

export const ReturnRequest = z.object({ bookingId: Id }).strict();
export type ReturnRequest = z.infer<typeof ReturnRequest>;

export const ReturnResponse = z.object({ booking: Booking, settlement: DepositSettlement }).strict();
export type ReturnResponse = z.infer<typeof ReturnResponse>;

/** Штраф, який виписує співробітник. Пізнє повернення рахує система, не співробітник. */
export const FineKind = PenaltyKind.exclude(["late-return"]);
/** Найбільший штраф: межа integer у PostgreSQL. Більша сума — помилка біля поля, а не 500 від бази. */
export const MAX_FINE_MINOR = 2_147_483_647;

export const FineRequest = z
  .object({ idempotencyKey: IdempotencyKey, bookingId: Id, kind: FineKind, amountMinor: MinorUnits.positive().max(MAX_FINE_MINOR) })
  .strict();
export type FineRequest = z.infer<typeof FineRequest>;

export const RepairRequest = z.object({ unitId: Id }).strict();
export type RepairRequest = z.infer<typeof RepairRequest>;

export const Reassignment = z.object({ bookingId: Id, fromUnitId: Id, toUnitId: Id }).strict();

export const RepairResponse = z
  .object({ unitId: Id, modelId: Id, locationId: Id, inRepairSince: Instant, reassigned: z.array(Reassignment), atRisk: z.array(Id) })
  .strict();
export type RepairResponse = z.infer<typeof RepairResponse>;

export const SCHEDULE_MAX_DAYS = 14;

export const ScheduleQuery = z
  .object({ from: LocalDate, days: z.coerce.number().pipe(z.int().min(1).max(SCHEDULE_MAX_DAYS)) })
  .strict();
export type ScheduleQuery = z.infer<typeof ScheduleQuery>;

export const ScheduleSlot = z
  .object({
    bookingId: Id, startsAt: Instant, endsAt: Instant, blockedUntil: Instant, status: BookingStatus,
    localStartsAt: LocalDateTime, localBlockedUntil: LocalDateTime,
  })
  .strict();

export const ScheduleUnit = z
  .object({
    unitId: Id,
    inventoryNumber: z.string(),
    modelId: Id,
    modelName: z.string(),
    inRepairSince: Instant.nullable(),
    slots: z.array(ScheduleSlot),
  })
  .strict();

export const ScheduleResponse = z
  .object({ from: LocalDate, days: z.int(), timeZone: TimeZone, units: z.array(ScheduleUnit) })
  .strict();
export type ScheduleResponse = z.infer<typeof ScheduleResponse>;
