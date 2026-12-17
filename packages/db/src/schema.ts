// Схема бази — лише Drizzle. Час — тільки timestamptz, гроші — цілі мінорні одиниці (integer).
// Обмеження, які Drizzle не виражає (EXCLUDE, CHECK, часткові унікальні індекси),
// лежать у власній міграції в src/sql/migrations з поясненням.
import { boolean, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { Quote } from "@rental/contracts";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const currencyEnum = pgEnum("currency", ["UAH", "PLN"]);
export const timeZoneEnum = pgEnum("time_zone", ["Europe/Kyiv", "Europe/Warsaw"]);
export const roleEnum = pgEnum("role", ["client", "staff"]);
export const categoryEnum = pgEnum("category", ["tents", "boats", "bikes", "camping", "water-safety"]);
export const bookingStatusEnum = pgEnum("booking_status", ["created", "confirmed", "issued", "returned", "cancelled", "no-show"]);
export const cancelReasonEnum = pgEnum("cancel_reason", ["client", "unconfirmed"]);
export const targetKindEnum = pgEnum("target_kind", ["model", "kit"]);
export const holdKindEnum = pgEnum("hold_kind", ["booking", "offer"]);
export const penaltyKindEnum = pgEnum("penalty_kind", ["late-return", "damage", "loss", "cleaning"]);
export const waitlistStatusEnum = pgEnum("waitlist_status", ["waiting", "offered", "booked", "cancelled"]);
export const offerStatusEnum = pgEnum("offer_status", ["pending", "accepted", "declined", "expired"]);
export const notificationKindEnum = pgEnum("notification_kind", [
  "booking-created", "booking-confirmed", "booking-cancelled", "booking-auto-cancelled", "booking-no-show",
  "booking-issued", "booking-returned", "booking-reassigned", "booking-at-risk", "waitlist-offer", "waitlist-offer-expired",
]);

export const locations = pgTable("locations", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  timeZone: timeZoneEnum("time_zone").notNull(),
  currency: currencyEnum("currency").notNull(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  role: roleEnum("role").notNull(),
  locationId: uuid("location_id").references(() => locations.id),
});

/** Сесії в PostgreSQL: вхід працює і без Redis. У cookie — токен, у базі — лише його хеш. */
export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  createdAt: ts("created_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

export const models = pgTable("models", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  category: categoryEnum("category").notNull(),
  description: text("description").notNull(),
});

/** Тариф моделі в пункті (валюта пункту). Зміна тарифу не впливає на створені броні — у них знімок ціни. */
export const tariffs = pgTable("tariffs", {
  modelId: uuid("model_id").notNull().references(() => models.id),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  currency: currencyEnum("currency").notNull(),
  day1: integer("day1").notNull(),
  days2to6: integer("days2to6").notNull(),
  days7plus: integer("days7plus").notNull(),
  weekendPercent: integer("weekend_percent").notNull(),
  deposit: integer("deposit").notNull(),
  lateFeePerHour: integer("late_fee_per_hour").notNull(),
  maintenanceMinutes: integer("maintenance_minutes").notNull(),
}, (t) => [primaryKey({ columns: [t.modelId, t.locationId] })]);

export const units = pgTable("units", {
  id: uuid("id").primaryKey(),
  modelId: uuid("model_id").notNull().references(() => models.id),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  inventoryNumber: text("inventory_number").notNull(),
  inRepairSince: ts("in_repair_since"),
}, (t) => [uniqueIndex("units_inventory_number_uq").on(t.inventoryNumber), index("units_model_location_idx").on(t.modelId, t.locationId)]);

export const kits = pgTable("kits", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  discountPercent: integer("discount_percent").notNull(),
});

export const kitParts = pgTable("kit_parts", {
  kitId: uuid("kit_id").notNull().references(() => kits.id),
  modelId: uuid("model_id").notNull().references(() => models.id),
  quantity: integer("quantity").notNull(),
}, (t) => [primaryKey({ columns: [t.kitId, t.modelId] })]);

export const bookings = pgTable("bookings", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  targetKind: targetKindEnum("target_kind").notNull(),
  modelId: uuid("model_id").references(() => models.id),
  kitId: uuid("kit_id").references(() => kits.id),
  targetName: text("target_name").notNull(),
  status: bookingStatusEnum("status").notNull(),
  atRisk: boolean("at_risk").notNull().default(false),
  cancelReason: cancelReasonEnum("cancel_reason"),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  /** Знімок ціни на момент бронювання. */
  quote: jsonb("quote").$type<Quote>().notNull(),
  contactName: text("contact_name").notNull(),
  contactPhone: text("contact_phone").notNull(),
  contactEmail: text("contact_email").notNull(),
  idempotencyKey: uuid("idempotency_key").notNull(),
  /** Хеш тіла запиту: той самий ключ з іншим запитом — помилка, а не тихий повтор. */
  requestHash: text("request_hash").notNull(),
  requestId: text("request_id").notNull(),
  createdAt: ts("created_at").notNull(),
  confirmBy: ts("confirm_by").notNull(),
  issuedAt: ts("issued_at"),
  returnedAt: ts("returned_at"),
  retainedMinor: integer("retained_minor"),
  depositRefundMinor: integer("deposit_refund_minor"),
  depositOutstandingMinor: integer("deposit_outstanding_minor"),
  /** Версія рядка для оптимістичних перевірок інваріантів при фіксації. */
  version: integer("version").notNull().default(1),
}, (t) => [
  uniqueIndex("bookings_user_idempotency_uq").on(t.userId, t.idempotencyKey),
  index("bookings_status_starts_idx").on(t.status, t.startsAt),
  index("bookings_location_starts_idx").on(t.locationId, t.startsAt),
  index("bookings_user_idx").on(t.userId),
]);

/**
 * Утримання одиниці бронню або пропозицією з листа очікування на [starts_at, blocked_until).
 * blocked_until = кінець + обслуговування. EXCLUDE-обмеження (міграція 0001) не дає
 * двом активним утриманням однієї одиниці перетнутись — навіть при помилці в коді.
 */
export const unitHolds = pgTable("unit_holds", {
  id: uuid("id").primaryKey().defaultRandom(),
  unitId: uuid("unit_id").notNull().references(() => units.id),
  modelId: uuid("model_id").notNull().references(() => models.id),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  kind: holdKindEnum("kind").notNull(),
  bookingId: uuid("booking_id").references(() => bookings.id),
  offerId: uuid("offer_id"),
  startsAt: ts("starts_at").notNull(),
  blockedUntil: ts("blocked_until").notNull(),
  active: boolean("active").notNull(),
}, (t) => [
  index("unit_holds_booking_idx").on(t.bookingId),
  index("unit_holds_offer_idx").on(t.offerId),
  index("unit_holds_model_idx").on(t.modelId, t.locationId),
]);

export const penalties = pgTable("penalties", {
  id: uuid("id").primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id),
  kind: penaltyKindEnum("kind").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  idempotencyKey: uuid("idempotency_key").notNull(),
  createdAt: ts("created_at").notNull(),
}, (t) => [uniqueIndex("penalties_booking_idempotency_uq").on(t.bookingId, t.idempotencyKey)]);

export const waitlistEntries = pgTable("waitlist_entries", {
  id: uuid("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  locationId: uuid("location_id").notNull().references(() => locations.id),
  targetKind: targetKindEnum("target_kind").notNull(),
  modelId: uuid("model_id").references(() => models.id),
  kitId: uuid("kit_id").references(() => kits.id),
  targetName: text("target_name").notNull(),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  contactName: text("contact_name").notNull(),
  contactPhone: text("contact_phone").notNull(),
  contactEmail: text("contact_email").notNull(),
  status: waitlistStatusEnum("status").notNull(),
  idempotencyKey: uuid("idempotency_key").notNull(),
  requestHash: text("request_hash").notNull(),
  createdAt: ts("created_at").notNull(),
}, (t) => [
  uniqueIndex("waitlist_user_idempotency_uq").on(t.userId, t.idempotencyKey),
  index("waitlist_location_status_idx").on(t.locationId, t.status, t.createdAt),
]);

export const waitlistOffers = pgTable("waitlist_offers", {
  id: uuid("id").primaryKey(),
  entryId: uuid("entry_id").notNull().references(() => waitlistEntries.id),
  status: offerStatusEnum("status").notNull(),
  offeredAt: ts("offered_at").notNull(),
  expiresAt: ts("expires_at").notNull(),
  bookingId: uuid("booking_id").references(() => bookings.id),
  requestId: text("request_id").notNull(),
}, (t) => [index("waitlist_offers_status_expires_idx").on(t.status, t.expiresAt)]);

/**
 * Outbox уведомлень: записується в тій самій транзакції, що й зміна стану.
 * Якщо Redis недоступний чи очищений (FLUSHALL), воркер доставляє незавершені записи звідси.
 */
export const notificationOutbox = pgTable("notification_outbox", {
  dedupeKey: text("dedupe_key").primaryKey(),
  payload: jsonb("payload").$type<{
    userId: string; kind: (typeof notificationKindEnum.enumValues)[number]; bookingId: string | null; offerId: string | null;
    money: { amountMinor: number; currency: "UAH" | "PLN" } | null;
  }>().notNull(),
  requestId: text("request_id").notNull(),
  createdAt: ts("created_at").notNull(),
  deliveredAt: ts("delivered_at"),
}, (t) => [index("notification_outbox_pending_idx").on(t.deliveredAt, t.createdAt)]);

/** Журнал уведомлень. dedupe_key унікальний — кожне уведомлення рівно один раз. */
export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  kind: notificationKindEnum("kind").notNull(),
  bookingId: uuid("booking_id").references(() => bookings.id),
  offerId: uuid("offer_id").references(() => waitlistOffers.id),
  amountMinor: integer("amount_minor"),
  currency: currencyEnum("currency"),
  dedupeKey: text("dedupe_key").notNull(),
  requestId: text("request_id").notNull(),
  createdAt: ts("created_at").notNull(),
}, (t) => [uniqueIndex("notifications_dedupe_uq").on(t.dedupeKey), index("notifications_user_created_idx").on(t.userId, t.createdAt)]);
