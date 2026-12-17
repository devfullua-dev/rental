// Інфраструктурні соглашения: образи з точними версіями, жодних паролів у репозиторії, повний .env.example.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const DOCKERFILES = ["apps/api/Dockerfile", "apps/worker/Dockerfile", "apps/web/Dockerfile"];
const COMPOSE = "docker-compose.yml";
const INFRA_FILES = [...DOCKERFILES, COMPOSE, "infra/nginx/nginx.conf", "infra/secrets/init-secrets.sh", "infra/docker/with-secrets.sh"];

/** Зовнішні образи: FROM у Dockerfile (крім посилань на стадії) та image: у compose (крім власних *:local). */
const externalImages = (): string[] => {
  const fromDockerfiles = DOCKERFILES.flatMap((file) => {
    const text = read(file);
    const stages = new Set([...text.matchAll(/^FROM\s+\S+\s+AS\s+(\S+)/gim)].map((m) => m[1]!.toLowerCase()));
    return [...text.matchAll(/^FROM\s+(\S+)/gim)].map((m) => m[1]!).filter((img) => !stages.has(img.toLowerCase()));
  });
  const fromCompose = [...read(COMPOSE).matchAll(/^\s+image:\s*(\S+)/gm)].map((m) => m[1]!).filter((img) => !img.endsWith(":local"));
  return [...fromDockerfiles, ...fromCompose];
};

/** Ключі зі схем Zod конфігурації всіх процесів (рядки виду «  KEY: z...»). */
const CONFIG_FILES = ["apps/api/src/config/env.ts", "apps/worker/src/config/env.ts", "apps/web/src/lib/config.ts", "packages/db/src/config.ts"];
const configKeys = () => [...new Set(CONFIG_FILES.flatMap((f) => [...read(f).matchAll(/^\s+([A-Z][A-Z0-9_]+):\s/gm)].map((m) => m[1]!)))];

describe("образи Docker", () => {
  it("знаходить усі зовнішні образи", () => {
    expect(externalImages().length).toBeGreaterThanOrEqual(DOCKERFILES.length + 3);
  });

  it.each(externalImages())("%s має точну версію, не latest і не лише мажорну", (image) => {
    expect(image).toMatch(/^[a-z0-9./-]+:\d+\.\d+(\.\d+)?(-[a-z0-9.-]+)?$/);
  });

  it.each(DOCKERFILES)("%s працює не від root і має healthcheck", (file) => {
    const text = read(file);
    expect(text).toMatch(/^USER node$/m);
    expect(text).toMatch(/^HEALTHCHECK /m);
  });
});

describe("секрети", () => {
  it.each(INFRA_FILES)("%s не містить облікових даних у URL", (file) => {
    expect(read(file)).not.toMatch(/[a-z]+:\/\/[^\s/:@$]+:[^\s/@$]+@/i);
  });

  it("compose передає паролі лише файлами (*_FILE), не значеннями", () => {
    const text = read(COMPOSE);
    expect(text).not.toMatch(/PASSWORD\s*:\s*(?!\S*_FILE)/);
    expect(text).not.toMatch(/(DATABASE|REDIS)_URL\s*:/);
    expect(text).toMatch(/POSTGRES_PASSWORD_FILE:/);
  });

  it(".env.example має лише заглушку пароля", () => {
    for (const [, password] of read(".env.example").matchAll(/^[A-Z_]+=\w+:\/\/[^:\s]*:([^@\s]+)@/gm)) expect(password).toBe("change-me");
  });
});

describe("сід у compose", () => {
  it("детермінований: фіксований SEED_ANCHOR за замовчуванням і сід лише в порожню базу", () => {
    const text = read(COMPOSE);
    const anchor = /SEED_ANCHOR:\s*\$\{SEED_ANCHOR:-([^}]+)\}/.exec(text)?.[1];
    expect(anchor).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    // Round-trip: рядок розбирається в ту саму мить, без нормалізації недійсної дати.
    expect(new Date(anchor!).toISOString().replace(".000Z", "Z")).toBe(anchor);
    expect(text).toMatch(/SEED_MODE:\s*\$\{SEED_MODE:-if-empty\}/);
  });
});

describe(".env.example", () => {
  const documented = new Set([...read(".env.example").matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]!));

  it("знаходить ключі конфігурації", () => {
    expect(configKeys()).toEqual(expect.arrayContaining(["DATABASE_URL", "API_URL", "HEALTH_FILE", "SEED_MODE"]));
  });

  it.each(configKeys())("описує %s", (key) => {
    expect(documented).toContain(key);
  });

  it.each(["HTTP_PORT", "DATABASE_URL_FILE", "REDIS_URL_FILE"])("описує змінну запуску в Docker %s", (key) => {
    expect(documented).toContain(key);
  });

  it("безпечні дефолти: secure cookie, сід вимкнено", () => {
    const text = read(".env.example");
    expect(text).toMatch(/^COOKIE_SECURE=true$/m);
    expect(text).toMatch(/^SEED_MODE=skip$/m);
  });
});
