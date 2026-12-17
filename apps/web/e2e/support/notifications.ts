// Журнал сповіщень: скільки записів кожного виду (з сумою) зараз на сторінці /notifications.
import type { Page } from "@playwright/test";
import { t } from "./ui.ts";

/** Записи журналу виглядають як «час — текст виду · Сума: …»; рахуємо ті, що закінчуються на шукане. */
export const countNotifications = async (page: Page, kinds: readonly string[]): Promise<Record<string, number>> => {
  await page.goto("/notifications");
  await page.getByRole("heading", { level: 1, name: t("notifications.title") }).waitFor();
  const items = await page.getByRole("main").getByRole("listitem").allTextContents();
  return Object.fromEntries(kinds.map((kind) => [kind, items.filter((text) => text.endsWith(` — ${kind}`)).length]));
};
