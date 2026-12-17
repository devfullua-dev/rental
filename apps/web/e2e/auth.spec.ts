// Вхід користувачем із сиду (httpOnly-cookie) і перевірка ролей на сторінках.
import { t } from "./support/ui.ts";
import { expect, signIn, test } from "./support/fixtures.ts";
import { CLIENTS } from "./support/seed.ts";

test("гість, клієнт і співробітник бачать лише дозволене; вихід завершує сесію", async ({ page, location }) => {
  const main = page.getByRole("main");

  await page.goto("/me/bookings");
  await expect(page.getByRole("banner")).toContainText(t("app.login.guest"));
  await expect(main).toContainText(t("app.loginRequired"));
  await page.goto("/desk");
  await expect(main).toContainText(t("app.staffRequired"));

  await signIn(page, CLIENTS.maria);
  await page.goto("/desk");
  await expect(main).toContainText(t("app.staffRequired"));
  await page.goto("/me/bookings");
  await expect(page.getByRole("heading", { level: 1, name: t("bookings.title") })).toBeVisible();
  await expect(main).not.toContainText(t("app.loginRequired"));

  await page.getByRole("button", { name: t("app.login.logout") }).click();
  await expect(page.getByRole("banner")).toContainText(t("app.login.guest"));
  await page.goto("/me/bookings");
  await expect(main).toContainText(t("app.loginRequired"));

  await signIn(page, location.staff);
  await page.goto("/desk");
  await expect(page.getByRole("heading", { level: 2, name: t("desk.issues") })).toBeVisible();
  await expect(main).not.toContainText(t("app.staffRequired"));
});
