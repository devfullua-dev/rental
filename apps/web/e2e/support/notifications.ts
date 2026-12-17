// Журнал сповіщень: скільки записів кожного виду (з сумою) з'явилось від заданого моменту.
// Журнал показує лише останні записи (ліміт API), тож рахуємо нові за часом, а не різницю загальних лічильників.
// Час звіряємо за міткою <time datetime> (UTC від сервера): показаний місцевий час залежить від пункту броні.
import type { Page } from "@playwright/test";
import { t } from "./ui.ts";

/** Текст запису: «DD.MM.YYYY HH:mm — текст виду · Сума: …». */
const KIND = /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2} — (.*)$/s;

/** since — момент за годинником сервера (`serverNow`): рахуються записи, створені не раніше. */
export const countNotificationsSince = async (page: Page, kinds: readonly string[], since: Date): Promise<Record<string, number>> => {
  await page.goto("/notifications");
  await page.getByRole("heading", { level: 1, name: t("notifications.title") }).waitFor();
  const entries = await page.getByRole("main").getByRole("listitem").evaluateAll((items) =>
    items.map((li) => ({ at: li.querySelector("time")?.getAttribute("datetime") ?? "", text: li.textContent ?? "" })));
  // Date заголовка має точність до секунди: відкидаємо мілісекунди й у міток.
  const sinceMs = Math.floor(since.getTime() / 1000) * 1000;
  const recent = entries.flatMap((e) => {
    const kind = KIND.exec(e.text.trim())?.[1];
    const at = Date.parse(e.at);
    if (kind === undefined || Number.isNaN(at)) throw new Error(`e2e: незрозумілий запис журналу «${e.text}»`);
    return Math.floor(at / 1000) * 1000 >= sinceMs ? [kind] : [];
  });
  return Object.fromEntries(kinds.map((kind) => [kind, recent.filter((k) => k === kind).length]));
};
