// Єдина конфігурація ESLint. Кожне правило відповідає пункту розділу «Соглашения» ТЗ.
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

/** Заборонені залежності (ТЗ: «Запрещённые зависимости»). */
const FORBIDDEN_PACKAGES = [
  "prisma", "@prisma/*", "typeorm", "@nestjs/typeorm", "axios", "moment", "moment-*",
  "lodash", "lodash.*", "lodash-es", "class-validator", "class-transformer",
  "redux", "@reduxjs/*", "react-redux", "zustand", "react-query", "@tanstack/*", "swr",
];
const forbiddenPatterns = [{ group: FORBIDDEN_PACKAGES, message: "Залежність заборонена ТЗ." }];

/** Перевід у часовий пояс пункту — лише в packages/domain/src/zoned-time.ts. */
const JOB_QUEUE_MODULE = "apps/api/src/jobs/job-queue.service.ts";
const TZ_MODULE = "packages/domain/src/zoned-time.ts";
/** Redis — лише через єдиний модуль packages/db/src/redis.ts. */
const REDIS_MODULE = "packages/db/src/redis.ts";
const redisPattern = { regex: "^(ioredis|redis|@redis/.+)$", message: "Redis — лише через модуль packages/db/src/redis.ts." };
const tzPattern = { group: ["date-fns", "date-fns/*", "@date-fns/*"], message: "Часові пояси — лише через модуль zoned-time у domain." };

/** Межі імпортів між пакетами. */
const boundary = (packages, message) => ({
  group: packages.flatMap((p) => [p, `${p}/*`]),
  message,
});

/**
 * Відносний шлях у чужий пакет (`../../worker/src/…`, `../../../packages/db/src/…`) обходить межі за іменами
 * пакетів, тож теж заборонений: між пакетами — лише `@rental/*` (регресія: межі ловили лише імена пакетів).
 */
const crossPackagePattern = {
  regex: "^(\\.\\./)+((apps|packages)/)?(api|worker|web|contracts|domain|db)/(src|test)(/|$)",
  message: "Між пакетами — лише через @rental/*, не відносним шляхом.",
};

const restrictImports = (...extra) => [
  "error",
  { patterns: [...forbiddenPatterns, tzPattern, redisPattern, crossPackagePattern, ...extra] },
];

const DB_BOUNDARY = boundary(["@rental/api", "@rental/worker", "@rental/web"], "db не імпортує застосунки.");

const DOMAIN_BOUNDARIES = [
  boundary(["@rental/db", "@rental/api", "@rental/worker", "@rental/web"], "domain залежить лише від contracts."),
  { group: ["drizzle-orm", "drizzle-orm/*", "pg", "ioredis", "bullmq", "@nestjs/*", "next", "next/*", "node:*", "fs", "http", "https", "net"], message: "domain не знає про базу, HTTP, Redis і середовище." },
];

/** Файли, де Next.js вимагає експорт за замовчуванням. */
const NEXT_DEFAULT_EXPORT_FILES = [
  "apps/web/src/app/**/{page,layout,loading,error,not-found,global-error,template,default,route,opengraph-image,icon}.tsx",
  "apps/web/next.config.ts",
  "apps/web/playwright.config.ts",
  "**/*.config.{ts,mjs}",
];

const DEFAULT_EXPORT = [{ selector: "ExportDefaultDeclaration", message: "Експорт за замовчуванням лише там, де його вимагає Next.js." }];
const CLOCK_ONLY = [
  { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "new Date() дозволено лише в модулі годинника." },
  { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: "Date.now() дозволено лише в модулі годинника." },
];
const MONEY = [
  { selector: "TSPropertySignature[typeAnnotation.typeAnnotation.type='TSNumberKeyword'][key.name=/(?:price|amount|deposit|fee|penalty|total|cost)$/i]", message: "Гроші — лише цілі мінорні одиниці через схему Money з contracts." },
];
const RAW_SQL = [
  { selector: "TaggedTemplateExpression[tag.name='sql']", message: "Сирий SQL дозволено лише в packages/db/src/sql/ з коментарем." },
  { selector: "CallExpression[callee.object.name='sql'][callee.property.name='raw']", message: "Сирий SQL дозволено лише в packages/db/src/sql/ з коментарем." },
];
/** Усі рядки інтерфейсу — в apps/web/messages/uk.json; даних через useEffect не завантажуємо. */
const WEB_JSX = [
  { selector: "JSXText[value=/\\p{L}/u]", message: "Рядки інтерфейсу — лише через t() з messages/uk.json." },
  { selector: "JSXExpressionContainer > Literal[value=/\\p{L}/u]", message: "Рядки інтерфейсу — лише через t() з messages/uk.json." },
  { selector: "JSXAttribute[name.name=/^(aria-label|title|placeholder|alt)$/] > Literal", message: "Рядки інтерфейсу — лише через t() з messages/uk.json." },
  { selector: "CallExpression[callee.name='useEffect'] CallExpression[callee.name='fetch']", message: "Дані для сторінок читаються в Server Components, не через useEffect." },
];
/** Кожне поле форми має пов'язаний label: сирі поля дозволені лише в компоненті field.tsx. */
const WEB_FIELD_COMPONENT = "apps/web/src/components/field.tsx";
const RAW_FORM_FIELDS = [
  { selector: "JSXOpeningElement[name.name=/^(input|select|textarea)$/]", message: "Поля форми — лише через компоненти field.tsx (з пов'язаним label)." },
];
/** e2e (ТЗ): елементи шукаються лише за роллю й доступним ім'ям; чекаємо на подію, а не на таймаут. */
const E2E_LOCATORS = [
  {
    selector: "CallExpression[callee.property.name=/^(locator|getByText|getByTestId|getByPlaceholder|getByAltText|getByTitle|\\$|\\$\\$|\\$eval|\\$\\$eval|waitForSelector)$/]",
    message: "e2e: елементи — лише getByRole / getByLabel, без CSS-селекторів, тексту й test id.",
  },
  { selector: "Property[key.name=/^(hasText|hasNotText)$/]", message: "e2e: звужуйте пошук роллю й ім'ям (filter({ has: getByRole(...) })), а не текстом." },
  { selector: "CallExpression[callee.property.name='waitForTimeout']", message: "e2e: чекайте на подію чи стан (expect, expect.poll), а не на таймаут." },
  { selector: "MemberExpression[object.name='test'][property.name='only']", message: "e2e: test.only не комітимо." },
];
const syntax = (...sets) => ["error", ...sets.flat()];

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/dist/**", "**/.next/**", "**/coverage/**", "**/migrations/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "no-restricted-imports": restrictImports(),
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" }],
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: "process.env дозволено лише в модулі конфігурації." },
      ],
    },
  },
  // Кореневі скрипти (генерація OpenAPI тощо) — не пакет: читають вихідні файли пакетів напряму.
  { files: ["scripts/**"], rules: { "no-restricted-imports": ["error", { patterns: [...forbiddenPatterns, tzPattern, redisPattern] }] } },
  // Межі пакетів
  {
    files: ["packages/domain/**"],
    rules: {
      "no-restricted-imports": restrictImports(...DOMAIN_BOUNDARIES),
    },
  },
  {
    files: [TZ_MODULE],
    rules: { "no-restricted-imports": ["error", { patterns: [...forbiddenPatterns, crossPackagePattern, ...DOMAIN_BOUNDARIES] }] },
  },
  {
    files: ["packages/contracts/**"],
    rules: {
      "no-restricted-imports": restrictImports(
        boundary(["@rental/domain", "@rental/db", "@rental/api", "@rental/worker", "@rental/web"], "contracts ні від чого не залежить."),
      ),
    },
  },
  {
    files: ["packages/db/**"],
    rules: {
      "no-restricted-imports": restrictImports(DB_BOUNDARY),
    },
  },
  {
    files: [REDIS_MODULE],
    rules: { "no-restricted-imports": ["error", { patterns: [...forbiddenPatterns, tzPattern, crossPackagePattern, DB_BOUNDARY] }] },
  },
  {
    files: ["apps/web/**"],
    rules: {
      "no-restricted-imports": restrictImports(
        boundary(["@rental/db", "@rental/domain", "@rental/api", "@rental/worker"], "web не імпортує db, domain та інші застосунки."),
        { group: ["ioredis", "bullmq", "drizzle-orm", "drizzle-orm/*", "pg"], message: "web працює з даними лише через API." },
      ),
    },
  },
  {
    files: ["apps/api/**"],
    rules: {
      "no-restricted-imports": restrictImports(
        boundary(["@rental/worker", "@rental/web"], "api і worker не імпортують один одного."),
      ),
    },
  },
  {
    files: ["apps/worker/**"],
    rules: {
      "no-restricted-imports": restrictImports(
        boundary(["@rental/api", "@rental/web"], "api і worker не імпортують один одного."),
        // Задачі ставить лише api: воркер не створює черг і не додає задач.
        { group: ["bullmq"], importNames: ["Queue", "FlowProducer", "JobScheduler"], message: "Задачі ставить лише api (apps/api/src/jobs)." },
      ),
    },
  },
  {
    // У api — лише один модуль постановки задач.
    files: ["apps/api/**"],
    ignores: [JOB_QUEUE_MODULE],
    rules: {
      "no-restricted-imports": restrictImports(
        boundary(["@rental/worker", "@rental/web"], "api і worker не імпортують один одного."),
        { group: ["bullmq"], message: "BullMQ — лише в модулі постановки задач apps/api/src/jobs/job-queue.service.ts." },
      ),
    },
  },
  // Синтаксичні правила: збираються з наборів, бо в flat config пізніший блок замінює правило повністю.
  { files: ["**/*.{ts,tsx,mts,mjs}"], rules: { "no-restricted-syntax": syntax(DEFAULT_EXPORT, CLOCK_ONLY, MONEY, RAW_SQL) } },
  { files: ["packages/db/src/sql/**"], rules: { "no-restricted-syntax": syntax(DEFAULT_EXPORT, CLOCK_ONLY, MONEY) } },
  { files: ["apps/web/**/*.tsx"], rules: { "no-restricted-syntax": syntax(DEFAULT_EXPORT, CLOCK_ONLY, MONEY, RAW_SQL, WEB_JSX, RAW_FORM_FIELDS) } },
  { files: [WEB_FIELD_COMPONENT], rules: { "no-restricted-syntax": syntax(DEFAULT_EXPORT, CLOCK_ONLY, MONEY, RAW_SQL, WEB_JSX) } },
  { files: NEXT_DEFAULT_EXPORT_FILES, rules: { "no-restricted-syntax": syntax(CLOCK_ONLY, MONEY, RAW_SQL, WEB_JSX, RAW_FORM_FIELDS) } },
  { files: ["**/*.config.{ts,mjs}"], rules: { "no-restricted-syntax": syntax(CLOCK_ONLY, MONEY) } },
  { files: ["apps/web/e2e/**"], rules: { "no-restricted-syntax": syntax(DEFAULT_EXPORT, CLOCK_ONLY, MONEY, RAW_SQL, E2E_LOCATORS) } },
  { files: ["**/src/config/**", "**/config.ts", "**/*.config.{ts,mjs}", "scripts/**"], rules: { "no-restricted-properties": "off" } },
  // Модуль годинника — єдине місце, де читається поточний час.
  { files: ["**/src/clock/**", "**/clock.ts", "scripts/**"], rules: { "no-restricted-syntax": syntax(DEFAULT_EXPORT, MONEY) } },
);
