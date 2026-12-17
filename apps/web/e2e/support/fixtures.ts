// Фікстури e2e: пункт проєкту і вхід користувачем сиду в окремому контексті браузера.
// Контексти успадковують налаштування проєкту — зокрема javaScriptEnabled, тож без-JS-проєкт справді без JS.
import { type BrowserContext, type BrowserContextOptions, expect, type Page, test as base } from "@playwright/test";
import { t } from "./ui.ts";
import { LOCATIONS, type SeedLocation, type SeedUser } from "./seed.ts";

export { expect };

/** Вхід: вибір користувача з сиду в шапці (форма працює і без JS). */
export const signIn = async (page: Page, user: SeedUser): Promise<void> => {
  await page.goto("/");
  await page.getByLabel(t("app.login.label"), { exact: true }).selectOption({ label: `${user.name} (${t(`app.login.${user.role}`)})` });
  await page.getByRole("button", { name: t("app.login.submit"), exact: true }).click();
  await expect(page.getByRole("banner")).toContainText(t("app.login.signedInAs", { name: user.name }));
};

interface Fixtures {
  location: SeedLocation;
  /** Новий контекст браузера з увійденим користувачем. */
  signedIn: (user: SeedUser) => Promise<Page>;
}

export const test = base.extend<Fixtures>({
  location: async ({ baseURL: _baseURL }, use, testInfo) => {
    const name = (testInfo.project.metadata as { location?: unknown }).location;
    const location = LOCATIONS.find((l) => l.name === name);
    if (!location) throw new Error(`e2e: у проєкті ${testInfo.project.name} не задано metadata.location`);
    await use(location);
  },
  signedIn: async ({ browser }, use, testInfo) => {
    const contexts: BrowserContext[] = [];
    const { baseURL, javaScriptEnabled, locale, viewport } = testInfo.project.use;
    const options: BrowserContextOptions = {
      ...(baseURL !== undefined && { baseURL }),
      ...(javaScriptEnabled !== undefined && { javaScriptEnabled }),
      ...(locale !== undefined && { locale }),
      ...(viewport !== undefined && { viewport }),
    };
    await use(async (user) => {
      const context = await browser.newContext(options);
      contexts.push(context);
      const page = await context.newPage();
      await signIn(page, user);
      return page;
    });
    for (const context of contexts) await context.close();
  },
});

/** Екранування для RegExp з тексту інтерфейсу (дати, суми). */
export const literal = (text: string): RegExp => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
