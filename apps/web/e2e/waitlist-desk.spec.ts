// Лист очікування (черга → звільнення місця → пропозиція з таймером → прийняття) і ремонт одиниці на стійці.
import { localDateIn, serverNow } from "./support/clock.ts";
import { expect, literal, test } from "./support/fixtures.ts";
import { countNotificationsSince } from "./support/notifications.ts";
import { CLIENTS, MODELS } from "./support/seed.ts";
import { dateTime, t } from "./support/ui.ts";

test("лист очікування: місце, звільнене відміною, пропонують першому в черзі, і він бронює", async ({ signedIn, location }, testInfo) => {
  // Намет чотиримісний — одна одиниця в пункті: одна бронь займає модель повністю.
  const holder = await signedIn(CLIENTS.maria);
  const waiter = await signedIn(CLIENTS.taras);
  const day = await localDateIn(holder.request, location.timeZone, 45 + 5 * location.slot + testInfo.repeatEachIndex);
  const [start, end] = [`${day}T10:00`, `${day}T18:00`];
  const when = t("bookings.interval", { start: dateTime(start), end: dateTime(end) });
  const offerKind = t("notifications.kinds.waitlist-offer");
  const since = await serverNow(waiter.request);

  const book = async (page: typeof holder) => {
    await page.goto(`/book?modelId=${MODELS.tent4.id}&locationId=${location.id}`);
    await page.getByLabel(t("quote.start"), { exact: true }).fill(start);
    await page.getByLabel(t("quote.end"), { exact: true }).fill(end);
    await page.getByLabel(t("book.phone"), { exact: true }).fill("+380631234567");
    await page.getByLabel(t("book.email"), { exact: true }).fill("client@example.com");
    await page.getByRole("button", { name: t("book.submit"), exact: true }).click();
  };

  await book(holder);
  await expect(holder.getByRole("heading", { name: t("book.summary") })).toBeVisible();

  // Другий клієнт отримує зрозумілу відмову і стає в чергу на свій інтервал.
  await book(waiter);
  await expect(waiter.getByRole("main")).toContainText(t("problems.unit-unavailable"));
  await waiter.getByRole("button", { name: t("book.waitlist") }).click();
  await expect(waiter.getByRole("main")).toContainText(t("book.waitlistJoined"));
  await waiter.goto("/me/bookings");
  const entry = waiter.getByRole("listitem", { name: literal(`${MODELS.tent4.name} ${when}`) });
  await expect(entry).toContainText(t("bookings.waiting"));

  // Перший клієнт відміняє бронь — місце звільняється.
  await holder.goto("/me/bookings");
  const held = holder.getByRole("listitem", { name: literal(when) });
  await held.getByRole("button", { name: t("bookings.cancel") }).click();
  await expect(held).toContainText(t("status.cancelled"));

  // Пропозицію ставить фоновий процес: чекаємо, доки вона з'явиться (оновлюючи сторінку), а не фіксований час.
  await expect(async () => {
    await waiter.reload();
    await expect(entry.getByRole("timer")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 60_000, intervals: [1_000, 2_000] });
  await expect(entry.getByRole("timer")).toContainText(/\d+/);
  await entry.getByRole("button", { name: t("bookings.accept") }).click();

  await expect(async () => {
    await waiter.goto("/me/bookings");
    await expect(waiter.getByRole("listitem", { name: literal(`${MODELS.tent4.name} ${t("status.confirmed")} · ${when}`) })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  // Пропозицію надіслано рівно один раз.
  await expect.poll(async () => (await countNotificationsSince(waiter, [offerKind], since))[offerKind], { timeout: 60_000, intervals: [2_000] }).toBe(1);
});

test("пункт: одиниця йде в ремонт і позначається в розкладі", async ({ signedIn, location }) => {
  const staff = await signedIn(location.staff);
  await staff.goto("/desk");
  const units = staff.getByLabel(t("desk.repairUnit"), { exact: true });
  const option = units.getByRole("option", { name: literal(` · ${MODELS.sleeping.name}`) }).first();
  const label = ((await option.textContent()) ?? "").trim();
  expect(label, "у пункті є справна одиниця «Спальник»").not.toBe("");

  await units.selectOption({ label });
  await staff.getByRole("button", { name: t("desk.repairSubmit") }).click();
  await expect(staff.getByRole("rowheader", { name: `${label} · ${t("desk.inRepair")}` })).toBeVisible();
  // Одиниця в ремонті більше не пропонується для ремонту.
  await expect(units.getByRole("option", { name: label, exact: true })).toHaveCount(0);
});
