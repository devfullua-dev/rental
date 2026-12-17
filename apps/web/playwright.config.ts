// e2e проти `docker compose up` (запуск: `pnpm e2e` у корені — scripts/e2e.mjs піднімає окремий стек і передає адресу).
// Два проєкти: з JavaScript і без нього (ТЗ: форми бронювання, відміни й пункту працюють без JS).
// Кожен проєкт працює у своєму пункті (metadata.location, див. e2e/support/fixtures.ts), тож їхні броні не перетинаються.
import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) throw new Error("E2E_BASE_URL не задано — запускайте e2e через `pnpm e2e` у корені репозиторію");

export default defineConfig({
  testDir: "./e2e",
  // Один воркер: сповіщення й «Мої броні» спільні для користувача, тож тести не змагаються за ті самі дані.
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  // Без ретраїв: нестабільний тест має падати, а не ховатися.
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    locale: "uk-UA",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium-js",
      metadata: { location: "Київ" },
      use: { ...devices["Desktop Chrome"], javaScriptEnabled: true },
    },
    {
      name: "chromium-no-js",
      metadata: { location: "Варшава" },
      // Сценарії з позначкою @js перевіряють те, чого без JS немає за визначенням (миттєва перевірка полів).
      grepInvert: /@js\b/,
      use: { ...devices["Desktop Chrome"], javaScriptEnabled: false },
    },
  ],
});
