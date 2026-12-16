// ТЗ: «Миграции сгенерированы drizzle-kit и закоммичены. Существующую миграцию не правят — только новая».
// 1) drizzle-kit check — цілісність журналу і знімків;
// 2) генерація в тимчасову копію не повинна дати нової міграції (схема = міграції);
// 3) жоден закомічений файл міграції не змінювався після свого першого коміту.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const DB = resolve("packages/db");
const DIR = join(DB, "src/sql/migrations");
const KIT = join(DB, "node_modules/drizzle-kit/bin.cjs");
const errors = [];

const run = (args, env = {}) =>
  spawnSync(process.execPath, [KIT, ...args], { cwd: DB, encoding: "utf8", env: { ...process.env, ...env } });

const check = run(["check"]);
if (check.status !== 0) errors.push(`drizzle-kit check:\n${check.stdout}${check.stderr}`);

// Відносний шлях: drizzle-kit некоректно обробляє абсолютний out на Windows.
const tmpName = `.drift-check-${process.pid}`;
const tmp = join(DB, tmpName);
try {
  cpSync(DIR, tmp, { recursive: true });
  const before = readdirSync(tmp).sort().join(",");
  const gen = run(["generate", "--name", "drift-check"], { DRIZZLE_OUT: `./${tmpName}` });
  if (gen.status !== 0) errors.push(`drizzle-kit generate:\n${gen.stdout}${gen.stderr}`);
  const after = readdirSync(tmp).sort().join(",");
  if (before !== after) errors.push("схема Drizzle відрізняється від міграцій: запустіть `pnpm db:generate` і закомітьте нову міграцію");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const tracked = git("ls-files", "packages/db/src/sql/migrations/*.sql").split("\n").filter(Boolean);
for (const file of tracked) {
  const commits = git("log", "--format=%H", "--", file).split("\n").filter(Boolean);
  if (commits.length > 1) errors.push(`${file}: закомічену міграцію змінювали (${commits.length} комітів)`);
  if (git("diff", "HEAD", "--name-only", "--", file)) errors.push(`${file}: закомічена міграція змінена в робочій копії`);
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`check-migrations: ${tracked.length} закомічених міграцій, схема збігається`);
