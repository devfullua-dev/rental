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

const restrictImports = (...extra) => [
  "error",
  { patterns: [...forbiddenPatterns, tzPattern, redisPattern, ...extra] },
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

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/dist/**", "**/.next/**", "**/coverage/**", "**/migrations/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "no-restricted-imports": restrictImports(),
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", destructuredArrayIgnorePattern: "^_" }],
      "no-restricted-syntax": [
        "error",
        { selector: "ExportDefaultDeclaration", message: "Експорт за замовчуванням лише там, де його вимагає Next.js." },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "new Date() дозволено лише в модулі годинника." },
        { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: "Date.now() дозволено лише в модулі годинника." },
        { selector: "TSPropertySignature[typeAnnotation.typeAnnotation.type='TSNumberKeyword'][key.name=/(?:price|amount|deposit|fee|penalty|total|cost)$/i]", message: "Гроші — лише цілі мінорні одиниці через схему Money з contracts." },
      ],
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: "process.env дозволено лише в модулі конфігурації." },
      ],
    },
  },
  // Межі пакетів
  {
    files: ["packages/domain/**"],
    rules: {
      "no-restricted-imports": restrictImports(...DOMAIN_BOUNDARIES),
    },
  },
  {
    files: [TZ_MODULE],
    rules: { "no-restricted-imports": ["error", { patterns: [...forbiddenPatterns, ...DOMAIN_BOUNDARIES] }] },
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
    rules: { "no-restricted-imports": ["error", { patterns: [...forbiddenPatterns, tzPattern, DB_BOUNDARY] }] },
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
  // Сирий SQL — лише в packages/db/src/sql/
  {
    files: ["**/*.{ts,tsx,mts}"],
    ignores: ["packages/db/src/sql/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "ExportDefaultDeclaration", message: "Експорт за замовчуванням лише там, де його вимагає Next.js." },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "new Date() дозволено лише в модулі годинника." },
        { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: "Date.now() дозволено лише в модулі годинника." },
        { selector: "TSPropertySignature[typeAnnotation.typeAnnotation.type='TSNumberKeyword'][key.name=/(?:price|amount|deposit|fee|penalty|total|cost)$/i]", message: "Гроші — лише цілі мінорні одиниці через схему Money з contracts." },
        { selector: "TaggedTemplateExpression[tag.name='sql']", message: "Сирий SQL дозволено лише в packages/db/src/sql/ з коментарем." },
        { selector: "CallExpression[callee.object.name='sql'][callee.property.name='raw']", message: "Сирий SQL дозволено лише в packages/db/src/sql/ з коментарем." },
      ],
    },
  },
  // Винятки
  { files: NEXT_DEFAULT_EXPORT_FILES, rules: { "no-restricted-syntax": "off" } },
  { files: ["**/src/config/**", "**/config.ts", "**/*.config.{ts,mjs}", "scripts/**"], rules: { "no-restricted-properties": "off" } },
  {
    // Модуль годинника — єдине місце, де читається поточний час.
    files: ["**/src/clock/**", "**/clock.ts", "scripts/**"],
    rules: { "no-restricted-syntax": ["error", { selector: "ExportDefaultDeclaration", message: "Експорт за замовчуванням лише там, де його вимагає Next.js." }] },
  },
);
