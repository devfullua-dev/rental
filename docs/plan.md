# План робіт «Прокат»

Джерело вимог: `docs/test-assignment-30.md`. Кожен етап — серія комітів ≤600 рядків, Conventional Commits, кожен коміт проходить `pnpm verify`.
Після кожного етапу: звіт «що з ТЗ реалізовано / мета етапу / створені файли» + прогін перевірок, і зупинка до погодження.

## Актуальні версії (перевірено `npm view`, 2026-12-16; фіксуються точно, без `^`/`~`)
Node 24.15 · pnpm 12.29.0 · Next 16.5.2 · React 19.3.1 · NestJS 12.7 · drizzle-orm 0.45.4 · drizzle-kit 0.31.11 · pg 8.23 · Zod 4.6.7 · BullMQ 6.7 · ioredis 6.2 · pino 10.4 / nestjs-pino 5.3 · Vitest 5.1 · Testcontainers 12.2 · Playwright 1.66 · date-fns 4.4 + @date-fns/tz 1.5 · TypeScript 7.0 · ESLint 10 + typescript-eslint 8.76 + eslint-plugin-boundaries 7.4 · @asteasolutions/zod-to-openapi 9.3.
Підходи: Next 16 — `unstable_cache` з тегами + `updateTag` (Cache Components вимкнено на Етапі 9: без JS потокові `<Suspense>` не показуються, див. ADR 0004), `useActionState`, async `searchParams`; Zod 4 (`z.iso.datetime`, `.meta()` для OpenAPI); ESLint flat config.

---

## Етап 0 — підготовка (ВИКОНАНО)
- Мета: локальний git, pnpm-workspace, точні версії, `packageManager`, `engines`.
- Файли: `.gitignore`, `.npmrc` (save-exact, engine-strict), `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `docs/plan.md`.
- ТЗ: «Версії точні, є packageManager і engines, lockfile один» — закладено.

## Етап 1 — каркас монорепо і `pnpm verify`
- Мета: структура `apps/web|api|worker`, `packages/contracts|domain|db`; tsconfig base; ESLint flat з правилами: межі імпортів (web ↛ db/domain, api ↮ worker, domain → лише contracts), заборонені залежності, kebab-case файлів, `no-default-export` (крім файлів Next), заборона `process.env` поза `config`, `new Date()/Date.now()` поза модулем годинника, сирого SQL поза `packages/db/src/sql/`.
- Скрипти `scripts/check-exact-versions.ts`, `scripts/check-forbidden-deps.ts`; `pnpm verify` = typecheck + lint + versions + openapi diff + `drizzle-kit check`/generate-diff + тести.
- Vitest workspace, Testcontainers-хелпер.

## Етап 2 — `contracts`
- Zod-схеми запитів/відповідей (каталог, модель, ціна, бронь, відміна, desk-операції, сповіщення, лист очікування).
- Каталог помилок (problem+json `type` URI + HTTP статус), каталог задач BullMQ зі схемами даних.
- Гроші — `z.int()` у мінорних одиницях + валюта `UAH|PLN`. Генерація `openapi/openapi.json` + перевірка розбіжностей.

## Етап 3 — `domain` (чисті правила, час — параметром)
- `clock`/`tz.ts` — єдиний модуль переводу в TZ пункту (date-fns + @date-fns/tz).
- Ціна: ступені 1 / 2–6 / 7+, вихідні з коефіцієнтом, доба за календарем пункту, DST без зайвих/втрачених годин, комплект = сума − знижка, округлення один раз, застава.
- Доступність: інтервал + буфер обслуговування, підбір одиниці, комплект атомарно з переліком нестач.
- Штрафи: пізнє повернення (почата година, ліміт ціна доби за прострочену добу), відміна (>48 год безкоштовно, інакше перша доба).
- Життєвий цикл (машина станів), лист очікування (вибір першого підходящого).
- Тести ≥90% рядків: DST, ступені, комплект з нестачею, пізнє повернення з підміною.

## Етап 4 — `db`
- Drizzle-схема (усе `timestamptz`, гроші `integer`/`bigint`), міграції drizzle-kit.
- **Подвійні броні неможливі на рівні БД**: таблиця `unit_reservations` з `tstzrange` (інтервал + буфер) і `EXCLUDE USING gist (unit_id WITH =, period WITH &&)` для активних статусів (`btree_gist`) — сирий SQL у `packages/db/src/sql/` з коментарем.
- Ідемпотентність: `idempotency_key` UNIQUE на бронях; `notifications` UNIQUE(dedupe_key) — «рівно один раз»; `waitlist_offers` з частковим UNIQUE на (slot) для активної пропозиції — не двом одночасно.
- Детермінований сід (2 пункти, 12 моделей, ~60 одиниць, 3 комплекти, 5 користувачів, ~200 броней) — проходить ті самі доменні функції.
- Єдиний модуль Redis (префікси + TTL для кожного ключа).

## Етап 5 — `api` (NestJS)
- Конфіг через Zod при старті, pino JSON з `requestId` (заголовок `x-request-id` з web → у дані задач BullMQ).
- Сесія: вибір користувача з сиду → підписане httpOnly cookie; перевірка ролей до побічного ефекту.
- Ендпоінти каталогу, моделі (календар 60 днів), ціни, броні (транзакція + exclusion constraint → 50 паралельних = 1 успіх, решта problem+json `unit-unavailable`), відміна, desk (видача, прийом, штраф, ремонт → переназначення / «під загрозою»), лист очікування, сповіщення.
- Модуль постановки задач (єдиний), problem+json фільтр помилок. OpenAPI з контрактів.

## Етап 6 — `worker` (BullMQ)
- Задачі: авто-відміна непідтверджених (2 год), «не прийшов» (3 год), закінчення пропозиції листа очікування (30 хв), сповіщення.
- Ідемпотентність через умовні UPDATE у PostgreSQL. **Відновлення після FLUSHALL/простою**: періодичний reconciler сканує БД (джерело правди) і заново ставить/виконує прострочене — рівно один раз.

## Етап 7 — `web` (Next.js 16)
Рендеринг (як погоджено):
| Сторінка | Режим |
|---|---|
| `/` каталог | SSR з кешованими (`unstable_cache` + тег) даними, динамічні `searchParams` (фільтри в URL) |
| `/models/[id]` | кешований SSR з тегами (`model:{id}`, `availability:{modelId}`) + локальна клієнтська інтерактивність (вибір інтервалу, розрахунок ціни) |
| `/book` | динамічний SSR |
| `/me/bookings` | динамічний SSR |
| `/desk` | динамічний SSR |
| `/notifications` | динамічний SSR |
- Дані лише в Server Components; мутації — Server Actions + `useActionState`, одна Zod-схема в браузері/action/API, помилки біля полів, кожне поле з `label`.
- Форми бронювання, відміни, desk працюють без JS (звичайний `<form action>`), з JS — без перезавантаження.
- Точкова інвалідація: `revalidateTag('availability:{modelId}')`, `catalog`, — не весь кеш.
- Усі рядки — `apps/web/messages/uk.json`; повідомлення помилок за `type`. Таймер пропозиції листа очікування.

## Етап 8 — інфраструктура
- `docker compose up --build`: postgres, redis, migrate+seed (one-shot), api×2 за nginx, worker, web. Healthchecks, depends_on по готовності.
- Без Redis бронювання працює (кеш — fallback у БД; черги — reconciler доганяє). Опис у README.

## Етап 9 — інтеграційні та e2e тести
- Testcontainers: 50 паралельних броней; ремонт з переназначенням; лист очікування не двом; авто-відміна/«не прийшов» при зупиненому воркері та після FLUSHALL — рівно раз.
- Playwright проти compose: комплект → видача → пізній прийом → штраф, повернення застави, сповіщення; те саме з `javaScriptEnabled: false`; лише `getByRole`/`getByLabel`.
- Рішення (погоджено):
  - `pnpm e2e` (`scripts/e2e.mjs`) — окремий проєкт compose `rental-e2e` (порт 8089) з `docker-compose.e2e.yml`: щоразу `down -v` → чистий стан; фіксований `SEED_ANCHOR` у минулому, тож найближчі дні вільні від броней сиду. `--keep` лишає стек для дебагу.
  - Тести в `apps/web/e2e` (нового пакета немає), конфіг `apps/web/playwright.config.ts`; проєкти `chromium-js` (Київ) і `chromium-no-js` (Варшава, `javaScriptEnabled: false`); один воркер, без ретраїв.
  - Пізнє повернення без підробки годинника: бронь на найближчу хвилину, тест чекає, доки час сервера (заголовок `Date` nginx) перейде за кінець.
  - ESLint для `apps/web/e2e/**`: заборонені `locator`, `getByText`, `getByTestId`, `filter({ hasText })`, `waitForTimeout`, `test.only`.
  - `pnpm verify` — склад рівно за ТЗ; e2e-код він перевіряє typecheck і lint, а сам прогін — `pnpm e2e` (потрібен compose-стек).

## Етап 10 — документація і фінальна перевірка
- ADR: `0001-no-double-booking`, `0002-prices-and-time`, `0003-waitlist`, `0004-cache`.
- README: запуск, `pnpm verify`, трасування за `requestId`, поведінка без Redis, компроміси.
- Прохід ТЗ по пунктах із посиланням на файл/тест, прогін `pnpm verify` на кожному коміті історії.
