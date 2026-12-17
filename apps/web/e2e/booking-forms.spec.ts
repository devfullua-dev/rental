// Форма бронювання: помилки біля полів, подвійне натискання без дубля, відміна безкоштовна й з утриманням.
// Кожен тест бере свої дні (зсув + номер повтору), тож повтори (--repeat-each) не перетинаються.
import type { Page } from "@playwright/test";
import { t } from "./support/ui.ts";
import { dateTime as formatLocal } from "./support/ui.ts";
import { localDateIn } from "./support/clock.ts";
import { expect, literal, test } from "./support/fixtures.ts";
import { CLIENTS, MODELS, type SeedLocation } from "./support/seed.ts";

const openBooking = async (page: Page, modelId: string, location: SeedLocation) => {
  await page.goto(`/book?modelId=${modelId}&locationId=${location.id}`);
  await expect(page.getByLabel(t("quote.location"), { exact: true })).toHaveValue(location.id);
};

const fillBooking = async (page: Page, start: string, end: string) => {
  await page.getByLabel(t("quote.start"), { exact: true }).fill(start);
  await page.getByLabel(t("quote.end"), { exact: true }).fill(end);
  await page.getByLabel(t("book.phone"), { exact: true }).fill("+380671112233");
  await page.getByLabel(t("book.email"), { exact: true }).fill("maria@example.com");
};

test("валідація: помилки показуються біля полів, бронь не створюється", async ({ signedIn, location }) => {
  const page = await signedIn(CLIENTS.maria);
  await openBooking(page, MODELS.city.id, location);
  const day = await localDateIn(page.request, location.timeZone, 25);
  await page.getByLabel(t("quote.start"), { exact: true }).fill(`${day}T12:00`);
  await page.getByLabel(t("quote.end"), { exact: true }).fill(`${day}T10:00`);
  await page.getByLabel(t("book.phone"), { exact: true }).fill("abc");
  await page.getByRole("button", { name: t("book.submit"), exact: true }).click();

  await expect(page.getByLabel(t("quote.end"), { exact: true })).toHaveAccessibleDescription(t("fields.interval-order"));
  await expect(page.getByLabel(t("book.phone"), { exact: true })).toHaveAccessibleDescription(t("fields.invalid"));
  await expect(page.getByLabel(t("book.email"), { exact: true })).toHaveAccessibleDescription(t("fields.required"));
  for (const label of [t("quote.end"), t("book.phone"), t("book.email")]) await expect(page.getByLabel(label, { exact: true })).toHaveAttribute("aria-invalid", "true");
  // Введене не губиться.
  await expect(page.getByLabel(t("quote.start"), { exact: true })).toHaveValue(`${day}T12:00`);
  await expect(page.getByRole("heading", { name: t("book.summary") })).toHaveCount(0);

  // Інтервал у минулому відхиляє сервер — повідомлення за type помилки.
  const yesterday = await localDateIn(page.request, location.timeZone, -1);
  await fillBooking(page, `${yesterday}T10:00`, `${yesterday}T12:00`);
  await page.getByRole("button", { name: t("book.submit"), exact: true }).click();
  await expect(page.getByRole("main")).toContainText(t("problems.booking-in-past"));
  await expect(page.getByLabel(t("book.phone"), { exact: true })).not.toHaveAttribute("aria-invalid", "true");
});

test("миттєва перевірка полів до надсилання @js", async ({ signedIn, location }) => {
  const page = await signedIn(CLIENTS.maria);
  await openBooking(page, MODELS.city.id, location);
  await page.getByLabel(t("book.phone"), { exact: true }).fill("abc");
  await expect(page.getByLabel(t("book.phone"), { exact: true })).toHaveAccessibleDescription(t("fields.invalid"));
  // Поля, яких ще не торкались, не підсвічуються.
  await expect(page.getByLabel(t("book.email"), { exact: true })).not.toHaveAttribute("aria-invalid", "true");
  await page.getByLabel(t("book.phone"), { exact: true }).fill("+380671112233");
  await expect(page.getByLabel(t("book.phone"), { exact: true })).not.toHaveAttribute("aria-invalid", "true");
});

test("подвійне натискання «Забронювати» створює одну бронь; відміна за 48+ год безкоштовна", async ({ signedIn, location }, testInfo) => {
  const page = await signedIn(CLIENTS.maria);
  const day = await localDateIn(page.request, location.timeZone, 30 + 5 * location.slot + testInfo.repeatEachIndex);
  const [start, end] = [`${day}T10:00`, `${day}T18:00`];
  await openBooking(page, MODELS.mtb.id, location);
  await fillBooking(page, start, end);
  await page.getByRole("button", { name: t("book.submit"), exact: true }).dblclick();
  await expect(page.getByRole("heading", { name: t("book.summary") })).toBeVisible();

  await page.goto("/me/bookings");
  const cards = page.getByRole("listitem", { name: literal(t("bookings.interval", { start: formatLocal(start), end: formatLocal(end) })) });
  await expect(cards).toHaveCount(1);
  const card = cards.first();
  await expect(card).toHaveAccessibleName(literal(`${MODELS.mtb.name} ${t("status.created")}`));
  await expect(card).toContainText(t("bookings.cancelFree"));

  await card.getByRole("button", { name: t("bookings.cancel") }).click();
  await expect(card).toContainText(t("status.cancelled"));
  await page.reload();
  await expect(card).toHaveAccessibleName(literal(`${MODELS.mtb.name} ${t("status.cancelled")}`));
  await expect(card).not.toContainText(t("bookings.retained", { price: "" }).trim());
});

test("відміна менш ніж за 48 год утримує вартість першої доби", async ({ signedIn, location }, testInfo) => {
  const page = await signedIn(CLIENTS.maria);
  // Завтра: щонайбільше за 48 год від зараз і завжди в майбутньому. Різні години для повторів.
  const day = await localDateIn(page.request, location.timeZone, 1);
  const hour = String(10 + 5 * location.slot + testInfo.repeatEachIndex).padStart(2, "0");
  const [start, end] = [`${day}T${hour}:00`, `${day}T${hour}:30`];
  await openBooking(page, MODELS.city.id, location);
  await fillBooking(page, start, end);
  await page.getByRole("button", { name: t("book.submit"), exact: true }).click();
  await expect(page.getByRole("heading", { name: t("book.summary") })).toBeVisible();

  await page.goto("/me/bookings");
  const card = page.getByRole("listitem", { name: literal(t("bookings.interval", { start: formatLocal(start), end: formatLocal(end) })) });
  await expect(card).toHaveCount(1);
  // Текст повідомлення до суми: шаблон із порожнім маркером замість ціни.
  const notice = t("bookings.cancelPaid", { price: "\u0000" }).split("\u0000")[0]!;
  const text = (await card.textContent()) ?? "";
  const currency = t(`currency.${location.currency}`);
  const retained = new RegExp(`${notice}(\\d[\\d\u00a0]*,\\d{2}\u00a0${currency})`).exec(text)?.[1];
  expect(retained, "картка показує суму утримання").toBeTruthy();

  await card.getByRole("button", { name: t("bookings.cancel") }).click();
  await expect(card).toContainText(t("status.cancelled"));
  await page.reload();
  await expect(card).toHaveAccessibleName(literal(t("status.cancelled")));
  await expect(card).toContainText(t("bookings.retained", { price: retained! }));
});
