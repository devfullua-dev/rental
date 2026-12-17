// Головний сценарій ТЗ: клієнт бронює комплект → співробітник видає його й приймає із запізненням →
// штраф, повернення застави та сповіщення вірні. Проганяється в обох проєктах: з JavaScript і без нього.
// Запізнення справжнє: бронь на найближчу хвилину, тест чекає, доки час сервера перейде за її кінець.
import { t } from "./support/ui.ts";
import { dateTime as formatLocal, money as formatMoney } from "./support/ui.ts";
import { MINUTE_MS, imminentInterval, serverNow, waitForServerTimeAfter } from "./support/clock.ts";
import { expect, literal, test } from "./support/fixtures.ts";
import { countNotificationsSince } from "./support/notifications.ts";
import { CLIENTS, KAYAK_KIT, KAYAK_KIT_TARIFF } from "./support/seed.ts";

test("комплект: бронь, видача, пізній прийом, штраф, повернення застави й сповіщення", async ({ signedIn, location }) => {
  test.setTimeout(8 * MINUTE_MS);
  const money = (hryvnias: number) => formatMoney(hryvnias * location.minorPerHryvnia, location.currency);
  const deposit = money(KAYAK_KIT_TARIFF.depositHryvnias);
  // Повернення в межах першої години після кінця: одна почата година.
  const fee = money(KAYAK_KIT_TARIFF.lateFeePerHourHryvnias);
  const refund = money(KAYAK_KIT_TARIFF.depositHryvnias - KAYAK_KIT_TARIFF.lateFeePerHourHryvnias);
  const kinds = {
    created: t("notifications.kinds.booking-created"),
    confirmed: t("notifications.kinds.booking-confirmed"),
    issued: `${t("notifications.kinds.booking-issued")} · ${t("notifications.amount", { price: deposit })}`,
    returned: `${t("notifications.kinds.booking-returned")} · ${t("notifications.amount", { price: refund })}`,
  };

  const client = await signedIn(CLIENTS.olena);
  const since = await serverNow(client.request);

  // Каталог пункту → картка комплекту → оформлення.
  await client.goto(`/?locationId=${location.id}`);
  const kitCard = client.getByRole("listitem").filter({ has: client.getByRole("heading", { name: literal(KAYAK_KIT.name) }) });
  await kitCard.getByRole("link", { name: t("catalog.bookKit") }).click();
  await expect(client).toHaveURL(/\/book\?/);
  await expect(client.getByRole("heading", { name: t("book.kit", { name: KAYAK_KIT.name }) })).toBeVisible();
  await expect(client.getByLabel(t("quote.location"), { exact: true })).toHaveValue(location.id);

  const interval = await imminentInterval(client.request, location.timeZone);
  await client.getByLabel(t("quote.start"), { exact: true }).fill(interval.local.start);
  await client.getByLabel(t("quote.end"), { exact: true }).fill(interval.local.end);
  await expect(client.getByLabel(t("book.name"), { exact: true })).toHaveValue(CLIENTS.olena.name);
  await client.getByLabel(t("book.phone"), { exact: true }).fill("+380501234567");
  await client.getByLabel(t("book.email"), { exact: true }).fill("olena@example.com");
  await client.getByRole("button", { name: t("book.submit"), exact: true }).click();

  // Підсумок із розбивкою ціни й застави, потім підтвердження.
  await expect(client.getByRole("heading", { name: t("book.summary") })).toBeVisible();
  const quote = client.getByRole("region", { name: t("model.quoteTitle") });
  await expect(quote).toContainText(t("quote.deposit", { price: deposit }));
  await expect(quote).toContainText(t("quote.discount", { percent: 10 }));
  await client.getByRole("button", { name: t("bookings.confirm") }).click();
  await expect(client).toHaveURL(/\/me\/bookings$/);
  const when = t("bookings.interval", { start: formatLocal(interval.local.start), end: formatLocal(interval.local.end) });
  const card = client.getByRole("listitem", { name: literal(when) });
  await expect(card).toHaveAccessibleName(literal(`${KAYAK_KIT.name} ${t("status.confirmed")} · ${when}`));
  await expect(card).toContainText(t("bookings.deposit", { price: deposit }));

  // Співробітник видає комплект — бронь переходить у «Повернення на сьогодні».
  const staff = await signedIn(location.staff);
  await staff.goto("/desk");
  const bookingLabel = `${KAYAK_KIT.name} · ${formatLocal(interval.local.start)} — ${formatLocal(interval.local.end)}`;
  await staff.getByRole("button", { name: literal(`${t("desk.issue")}: ${bookingLabel}`) }).click();
  const receive = staff.getByRole("button", { name: literal(`${t("desk.receive")}: ${bookingLabel}`) });
  await expect(receive).toBeVisible();

  // Чекаємо, доки час сервера перейде за кінець броні, і приймаємо комплект.
  await waitForServerTimeAfter(staff.request, new Date(interval.end.getTime() + 1_000), 4 * MINUTE_MS);
  await staff.reload();
  await receive.click();
  await expect(receive).toBeHidden();
  // Повернена сьогодні бронь лишається в списку для штрафу — прийом зафіксовано.
  await expect(staff.getByLabel(t("desk.fineBooking"), { exact: true }).getByRole("option", { name: literal(`${t("status.returned")} · ${bookingLabel}`) })).toBeAttached();

  // Клієнт бачить штраф за пізнє повернення й повернену заставу.
  await client.goto("/me/bookings");
  await expect(card).toHaveAccessibleName(literal(`${t("status.returned")} · ${when}`));
  await expect(card).toContainText(t("bookings.penalty", { kind: t("penaltyKinds.late-return"), price: fee }));
  await expect(card).toContainText(t("bookings.refund", { price: refund }));
  await expect(card).not.toContainText(t("bookings.outstanding", { price: "" }).trim());

  // Кожне сповіщення приходить рівно один раз (доставляє воркер — чекаємо на появу, потім перевіряємо кількість).
  const expected = Object.fromEntries(Object.values(kinds).map((k) => [k, 1]));
  await expect.poll(() => countNotificationsSince(client, Object.values(kinds), since), { timeout: 2 * MINUTE_MS, intervals: [2_000] }).toEqual(expected);
});
