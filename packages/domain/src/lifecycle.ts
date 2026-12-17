// Життєвий цикл броні. Дедлайни рахуються від моментів, які передає викликач (час сервера).
import type { BookingStatus } from "@rental/contracts";
import { MINUTE_MS } from "./zoned-time.ts";

export const CONFIRM_WINDOW_MINUTES = 120;
export const NO_SHOW_AFTER_MINUTES = 180;

const TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  created: ["confirmed", "cancelled"],
  confirmed: ["issued", "cancelled", "no-show"],
  issued: ["returned"],
  returned: [],
  cancelled: [],
  "no-show": [],
};

export const canTransition = (from: BookingStatus, to: BookingStatus): boolean => TRANSITIONS[from].includes(to);

/** Статуси, у яких бронь тримає одиниці (бере участь в exclusion constraint). */
export const HOLDING_STATUSES: readonly BookingStatus[] = ["created", "confirmed", "issued"];
export const holdsUnits = (status: BookingStatus): boolean => HOLDING_STATUSES.includes(status);

/** Клієнт може відмінити бронь, поки її не видали. */
export const clientCanCancel = (status: BookingStatus): boolean => canTransition(status, "cancelled");

/** Видати бронь можна не раніше ніж за добу до початку. */
export const ISSUE_EARLY_HOURS = 24;
export const canIssueAt = (startsAt: Date, now: Date): boolean => startsAt.getTime() - now.getTime() <= ISSUE_EARLY_HOURS * 60 * MINUTE_MS;

export const confirmDeadline = (createdAt: Date): Date => new Date(createdAt.getTime() + CONFIRM_WINDOW_MINUTES * MINUTE_MS);
export const noShowAt = (startsAt: Date): Date => new Date(startsAt.getTime() + NO_SHOW_AFTER_MINUTES * MINUTE_MS);

/** Непідтверджена за 2 години бронь відміняється автоматично. */
export const shouldAutoCancel = (status: BookingStatus, createdAt: Date, now: Date): boolean =>
  status === "created" && now.getTime() >= confirmDeadline(createdAt).getTime();

/** Клієнт не прийшов протягом 3 годин після початку. */
export const shouldMarkNoShow = (status: BookingStatus, startsAt: Date, now: Date): boolean =>
  status === "confirmed" && now.getTime() >= noShowAt(startsAt).getTime();

/** Бронь видана, а кінець минув — повернення запізнюється. */
export const isOverdue = (status: BookingStatus, endsAt: Date, now: Date): boolean =>
  status === "issued" && now.getTime() > endsAt.getTime();
