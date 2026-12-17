// Користувачі, сесії, «мої броні», уведомлення.
import type { MyBookingsResponse, Notification, UserSummary } from "@rental/contracts";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import type { Db } from "../client.ts";
import { toBookingDtos } from "../flows/booking-dto.ts";
import { toEntryDto, toOfferDto } from "../flows/waitlist.ts";
import { bookings, notifications, sessions, users, waitlistEntries, waitlistOffers } from "../schema.ts";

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

export const loadMyBookings = async (db: Db, userId: string): Promise<MyBookingsResponse> => {
  const rows = await db.select().from(bookings).where(eq(bookings.userId, userId)).orderBy(desc(bookings.startsAt), asc(bookings.id));
  const entries = await db
    .select()
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.userId, userId), inArray(waitlistEntries.status, ["waiting", "offered"])))
    .orderBy(asc(waitlistEntries.createdAt));
  const offers = entries.length
    ? await db.select().from(waitlistOffers).where(and(inArray(waitlistOffers.entryId, entries.map((e) => e.id)), eq(waitlistOffers.status, "pending")))
    : [];
  return {
    bookings: await toBookingDtos(db, rows),
    waitlist: entries.map((e) => {
      const offer = offers.find((o) => o.entryId === e.id);
      return { entry: toEntryDto(e), offer: offer ? toOfferDto(offer) : null };
    }),
  };
};

export const NOTIFICATIONS_LIMIT = 200;

export const loadNotifications = async (db: Db, userId: string): Promise<Notification[]> => {
  const rows = await db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(NOTIFICATIONS_LIMIT);
  return rows.map((n) => ({
    id: n.id, kind: n.kind, bookingId: n.bookingId, offerId: n.offerId, createdAt: n.createdAt.toISOString(),
    money: n.amountMinor !== null && n.currency !== null ? { amountMinor: n.amountMinor, currency: n.currency } : null,
  }));
};
