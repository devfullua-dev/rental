// Лист очікування. Звільнене місце пропонується на 30 хвилин першому підходящому в черзі.
// Пропозиція утримує одиниці так само, як бронь (exclusion constraint у базі),
// тому одне місце фізично не може бути запропоноване двом одночасно.
import { OFFER_TTL_MINUTES } from "@rental/contracts";
import { MINUTE_MS } from "./zoned-time.ts";

export interface WaitlistCandidate {
  entryId: string;
  createdAt: Date;
  status: "waiting" | "offered" | "booked" | "cancelled";
}

export const offerExpiresAt = (now: Date): Date => new Date(now.getTime() + OFFER_TTL_MINUTES * MINUTE_MS);

export const isOfferExpired = (expiresAt: Date, now: Date): boolean => now.getTime() >= expiresAt.getTime();

/** Черга: раніше записаний — раніше отримує пропозицію; при рівному часі — за id. */
export const queueOrder = <T extends WaitlistCandidate>(entries: readonly T[]): T[] =>
  [...entries].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.entryId.localeCompare(b.entryId));

/**
 * Перший підходящий: у статусі «очікує» і його інтервал зараз можна забезпечити.
 * Той, хто вже має пропозицію чи бронь, пропускається — наступному.
 */
export const pickCandidate = <T extends WaitlistCandidate>(entries: readonly T[], canFulfil: (entry: T) => boolean): T | null =>
  queueOrder(entries).find((e) => e.status === "waiting" && canFulfil(e)) ?? null;
