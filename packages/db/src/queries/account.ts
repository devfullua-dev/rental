// Користувачі, сесії, «мої броні», уведомлення.
import type { MyBookingsResponse, Notification, UserSummary } from "@rental/contracts";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import type { Db } from "../client.ts";
import { toBookingDtos } from "../flows/booking-dto.ts";
import { toEntryDto, toOfferDto } from "../flows/waitlist.ts";
import { bookings, locations, notifications, sessions, users, waitlistEntries, waitlistOffers } from "../schema.ts";
import { toLocalDateTime } from "@rental/domain";

export const listUsers = async (db: Db): Promise<UserSummary[]> => db.select().from(users).orderBy(asc(users.role), asc(users.name));

export const findUser = async (db: Db, id: string): Promise<UserSummary | null> => (await db.select().from(users).where(eq(users.id, id)))[0] ?? null;

/** У базі лише хеш токена; сам токен живе в httpOnly-cookie. */
export const createSession = async (db: Db, tokenHash: string, userId: string, now: Date, expiresAt: Date): Promise<void> => {
  await db.insert(sessions).values({ tokenHash, userId, createdAt: now, expiresAt });
};

export const findSessionUser = async (db: Db, tokenHash: string, now: Date): Promise<UserSummary | null> => {
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)));
  return row?.user ?? null;
};

export const deleteSession = async (db: Db, tokenHash: string): Promise<void> => {
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
};

const zonesOf = async (db: Db) => new Map((await db.select({ id: locations.id, timeZone: locations.timeZone }).from(locations)).map((l) => [l.id, l.timeZone]));

export const loadMyBookings = async (db: Db, userId: string, now: Date): Promise<MyBookingsResponse> => {
  const zones = await zonesOf(db);
  const rows = await db.select().from(bookings).where(eq(bookings.userId, userId)).orderBy(desc(bookings.startsAt), asc(bookings.id));
  const entries = await db
    .select()
    .from(waitlistEntries)
    // Запис, інтервал якого вже почався, не показується, навіть якщо звірка ще не закрила його.
    .where(and(eq(waitlistEntries.userId, userId), inArray(waitlistEntries.status, ["waiting", "offered"]), gt(waitlistEntries.startsAt, now)))
    .orderBy(asc(waitlistEntries.createdAt));
  const offers = entries.length
    ? await db.select().from(waitlistOffers).where(and(inArray(waitlistOffers.entryId, entries.map((e) => e.id)), eq(waitlistOffers.status, "pending")))
    : [];
  return {
    bookings: await toBookingDtos(db, rows),
    waitlist: entries.map((e) => {
      const offer = offers.find((o) => o.entryId === e.id);
      return { entry: toEntryDto(e, zones.get(e.locationId)!), offer: offer ? toOfferDto(offer, now) : null };
    }),
  };
};

export const NOTIFICATIONS_LIMIT = 200;

export const loadNotifications = async (db: Db, userId: string): Promise<Notification[]> => {
  const rows = await db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(NOTIFICATIONS_LIMIT);
  const zones = await zonesOf(db);
  const bookingIds = rows.flatMap((n) => (n.bookingId ? [n.bookingId] : []));
  const offerIds = rows.flatMap((n) => (n.offerId ? [n.offerId] : []));
  const bookingLoc = new Map(bookingIds.length ? (await db.select({ id: bookings.id, loc: bookings.locationId }).from(bookings).where(inArray(bookings.id, bookingIds))).map((r) => [r.id, r.loc]) : []);
  const offerLoc = new Map(offerIds.length ? (await db.select({ id: waitlistOffers.id, loc: waitlistEntries.locationId }).from(waitlistOffers).innerJoin(waitlistEntries, eq(waitlistEntries.id, waitlistOffers.entryId)).where(inArray(waitlistOffers.id, offerIds))).map((r) => [r.id, r.loc]) : []);
  return rows.map((n) => {
    const zone = zones.get((n.bookingId ? bookingLoc.get(n.bookingId) : offerLoc.get(n.offerId!))!)!;
    return {
    id: n.id, kind: n.kind, bookingId: n.bookingId, offerId: n.offerId, createdAt: n.createdAt.toISOString(),
    money: n.amountMinor !== null && n.currency !== null ? { amountMinor: n.amountMinor, currency: n.currency } : null,
      createdAtLocal: toLocalDateTime(n.createdAt, zone), timeZone: zone,
    };
  });
};
