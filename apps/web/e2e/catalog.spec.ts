// Каталог (фільтри в URL, доступність на дати) і сторінка моделі (календар на 60 днів, ціна з розбивкою по добах).
import { t } from "./support/ui.ts";
import { date as formatDate, money as formatMoney } from "./support/ui.ts";
import { addDays, localDateIn } from "./support/clock.ts";
import { expect, literal, test } from "./support/fixtures.ts";
import { MODELS, MTB_TARIFF } from "./support/seed.ts";

test("каталог: фільтри пункту, категорії й дат зберігаються в URL і показують доступність", async ({ page, location }) => {
  // Далекі дні без броней інших тестів: усі одиниці вільні.
  const from = await localDateIn(page.request, location.timeZone, 20);
  const to = addDays(from, 2);
  await page.goto("/");
  await page.getByLabel(t("catalog.location"), { exact: true }).selectOption({ label: location.name });
  await page.getByLabel(t("catalog.category"), { exact: true }).selectOption({ label: t("categories.bikes") });
  await page.getByLabel(t("catalog.from"), { exact: true }).fill(from);
  await page.getByLabel(t("catalog.to"), { exact: true }).fill(to);
  await page.getByRole("button", { name: t("catalog.apply") }).click();

  await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ locationId: location.id, category: "bikes", from, to });
  const cards = page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("heading", { level: 2 }) });
  const bikes = [[MODELS.mtb.name, 2], [MODELS.city.name, 2], [MODELS.kids.name, 1]] as const;
  await expect(cards).toHaveCount(bikes.length);
  for (const [name, total] of bikes) {
    const card = cards.filter({ has: page.getByRole("link", { name, exact: true }) });
    await expect(card).toContainText(`${location.name} · ${t("categories.bikes")}`);
    await expect(card).toContainText(t("catalog.free", { free: total, total }));
  }

  // Перезавантаження: фільтри відновлюються з URL.
  await page.reload();
  await expect(page.getByLabel(t("catalog.location"), { exact: true })).toHaveValue(location.id);
  await expect(page.getByLabel(t("catalog.category"), { exact: true })).toHaveValue("bikes");
  await expect(page.getByLabel(t("catalog.from"), { exact: true })).toHaveValue(from);
  await expect(cards).toHaveCount(bikes.length);

  await page.getByRole("link", { name: t("catalog.reset") }).click();
  await expect.poll(() => new URL(page.url()).search).toBe("");
  await expect(page.getByLabel(t("catalog.category"), { exact: true })).toHaveValue("");
  await expect(cards.first()).toContainText(t("catalog.pickDates"));
});

test("каталог: кінець раніше за початок — помилка біля поля, а не порожній результат", async ({ page }) => {
  await page.goto("/?from=2030-01-10&to=2030-01-05");
  await expect(page.getByLabel(t("catalog.to"), { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel(t("catalog.to"), { exact: true })).toHaveAccessibleDescription(t("fields.interval-order"));
});

test("модель: тариф, календар на 60 днів у поясі пункту й ціна за 7 діб з вихідними", async ({ page, location }) => {
  await page.goto(`/models/${MODELS.mtb.id}?locationId=${location.id}`);
  await expect(page.getByRole("heading", { level: 1, name: MODELS.mtb.name })).toBeVisible();

  const calendar = page.getByRole("region", { name: t("model.calendar", { zone: location.timeZone }) });
  const days = calendar.getByRole("listitem");
  await expect(days).toHaveCount(60);
  const today = await localDateIn(page.request, location.timeZone, 0);
  await expect(days.first()).toContainText(`${formatDate(today)}: `);

  // 7 діб поспіль містять рівно 2 вихідні: ступінь 7+, вихідні дорожчі на коефіцієнт моделі.
  const start = await localDateIn(page.request, location.timeZone, 40);
  await page.getByLabel(t("quote.location"), { exact: true }).selectOption(location.id);
  await page.getByLabel(t("quote.start"), { exact: true }).fill(`${start}T10:00`);
  await page.getByLabel(t("quote.end"), { exact: true }).fill(`${addDays(start, 7)}T10:00`);
  await page.getByRole("button", { name: t("quote.calculate") }).click();

  const quote = page.getByRole("region", { name: t("model.quoteTitle") });
  await expect(quote).toContainText(t("quote.days", { count: 7, tier: t("quote.tier.days7plus") }));
  const lines = await quote.getByRole("listitem").allTextContents();
  expect(lines).toHaveLength(7);
  expect(lines.filter((l) => l.includes(t("quote.dayWeekend", { date: "" }).trim()))).toHaveLength(2);
  const weekday = MTB_TARIFF.days7plusHryvnias * location.minorPerHryvnia;
  const weekend = (weekday * MTB_TARIFF.weekendPercent) / 100;
  await expect(quote).toContainText(t("quote.total", { price: formatMoney(5 * weekday + 2 * weekend, location.currency) }));
  await expect(quote).toContainText(literal(t("quote.deposit", { price: "" }).trim()));
  await expect(page.getByRole("link", { name: t("model.book") })).toBeVisible();
});
