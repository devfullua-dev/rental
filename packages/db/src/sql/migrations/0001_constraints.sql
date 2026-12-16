-- Сирий SQL: Drizzle-схема не вміє виражати EXCLUDE, CHECK і часткові унікальні індекси.
-- Це інваріанти, які має гарантувати сама база, а не код застосунку.

-- btree_gist потрібен, щоб поєднати рівність unit_id (btree) і перетин діапазонів (gist) в одному EXCLUDE.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
-- Головна гарантія від подвійних броней: два активні утримання однієї одиниці не перетинаються.
-- Діапазон напіввідкритий [starts_at, blocked_until), тож повернення о 10:00 і нова бронь з 10:00 не конфліктують.
ALTER TABLE "unit_holds" ADD CONSTRAINT "unit_holds_no_overlap"
  EXCLUDE USING gist ("unit_id" WITH =, tstzrange("starts_at", "blocked_until", '[)') WITH &&) WHERE ("active");
--> statement-breakpoint
ALTER TABLE "unit_holds" ADD CONSTRAINT "unit_holds_period_chk" CHECK ("blocked_until" > "starts_at");
--> statement-breakpoint
-- Утримання належить рівно одному власнику відповідно до виду.
ALTER TABLE "unit_holds" ADD CONSTRAINT "unit_holds_owner_chk" CHECK (
  ("kind" = 'booking' AND "booking_id" IS NOT NULL AND "offer_id" IS NULL) OR
  ("kind" = 'offer' AND "offer_id" IS NOT NULL)
);
--> statement-breakpoint
-- Зовнішній ключ на пропозицію: у Drizzle-схемі таблиця пропозицій оголошена пізніше.
ALTER TABLE "unit_holds" ADD CONSTRAINT "unit_holds_offer_fk" FOREIGN KEY ("offer_id") REFERENCES "waitlist_offers"("id");
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_period_chk" CHECK ("ends_at" > "starts_at");
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_target_chk" CHECK (
  ("target_kind" = 'model' AND "model_id" IS NOT NULL AND "kit_id" IS NULL) OR
  ("target_kind" = 'kit' AND "kit_id" IS NOT NULL AND "model_id" IS NULL)
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_money_chk" CHECK (
  coalesce("retained_minor", 0) >= 0 AND coalesce("deposit_refund_minor", 0) >= 0 AND coalesce("deposit_outstanding_minor", 0) >= 0
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cancel_reason_chk" CHECK (("status" = 'cancelled') = ("cancel_reason" IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_period_chk" CHECK ("ends_at" > "starts_at");
--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_target_chk" CHECK (
  ("target_kind" = 'model' AND "model_id" IS NOT NULL AND "kit_id" IS NULL) OR
  ("target_kind" = 'kit' AND "kit_id" IS NOT NULL AND "model_id" IS NULL)
);
--> statement-breakpoint
ALTER TABLE "tariffs" ADD CONSTRAINT "tariffs_values_chk" CHECK (
  "day1" >= 0 AND "days2to6" >= 0 AND "days7plus" >= 0 AND "deposit" >= 0 AND "late_fee_per_hour" >= 0
  AND "maintenance_minutes" >= 0 AND "weekend_percent" BETWEEN 100 AND 500
);
--> statement-breakpoint
ALTER TABLE "kits" ADD CONSTRAINT "kits_discount_chk" CHECK ("discount_percent" BETWEEN 0 AND 100);
--> statement-breakpoint
ALTER TABLE "kit_parts" ADD CONSTRAINT "kit_parts_quantity_chk" CHECK ("quantity" > 0);
--> statement-breakpoint
ALTER TABLE "penalties" ADD CONSTRAINT "penalties_amount_chk" CHECK ("amount_minor" > 0);
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_money_chk" CHECK (("amount_minor" IS NULL) = ("currency" IS NULL));
--> statement-breakpoint
-- Лист очікування: у записі щонайбільше одна активна пропозиція.
CREATE UNIQUE INDEX "waitlist_offers_one_pending_uq" ON "waitlist_offers" ("entry_id") WHERE "status" = 'pending';
--> statement-breakpoint
-- Клієнт не стає в чергу двічі на той самий інтервал тієї самої моделі/комплекту.
CREATE UNIQUE INDEX "waitlist_active_entry_uq" ON "waitlist_entries"
  ("user_id", "location_id", "target_kind", coalesce("model_id", "kit_id"), "starts_at", "ends_at")
  WHERE "status" IN ('waiting', 'offered');
