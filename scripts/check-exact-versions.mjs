// ТЗ: «Версии всех зависимостей указаны точно, без ^ и ~. Есть packageManager и engines, lockfile один».
// Також перевіряє заборонені залежності в усіх package.json.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const FORBIDDEN = [
  /^prisma$/, /^@prisma\//, /^typeorm$/, /^@nestjs\/typeorm$/, /^axios$/, /^moment(-.*)?$/,
  /^lodash([.-].*)?$/, /^class-validator$/, /^class-transformer$/, /^redux$/, /^@reduxjs\//,
  /^react-redux$/, /^zustand$/, /^react-query$/, /^@tanstack\//, /^swr$/,
];
const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const errors = [];

const manifests = ["package.json"];
for (const root of ["apps", "packages"]) {
  for (const dir of readdirSync(root)) {
    const p = join(root, dir, "package.json");
    if (existsSync(p)) manifests.push(p);
  }
}

for (const file of manifests) {
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    for (const [name, range] of Object.entries(pkg[field] ?? {})) {
      if (FORBIDDEN.some((re) => re.test(name))) errors.push(`${file}: заборонена залежність ${name}`);
      if (range === "workspace:*") continue;
      if (!EXACT.test(range)) errors.push(`${file}: ${name}@${range} — версія не точна`);
    }
  }
}

const root = JSON.parse(readFileSync("package.json", "utf8"));
if (!/^pnpm@\d+\.\d+\.\d+$/.test(root.packageManager ?? "")) errors.push("package.json: немає точного packageManager");
if (!root.engines?.node || !root.engines?.pnpm) errors.push("package.json: немає engines.node / engines.pnpm");

const lockfiles = ["package-lock.json", "yarn.lock", "bun.lockb", "bun.lock"].filter(existsSync);
if (!existsSync("pnpm-lock.yaml")) errors.push("немає pnpm-lock.yaml");
for (const l of lockfiles) errors.push(`зайвий lockfile: ${l}`);
for (const m of manifests.slice(1)) {
  const dir = m.replace(/package\.json$/, "");
  if (existsSync(join(dir, "pnpm-lock.yaml"))) errors.push(`зайвий lockfile у ${dir}`);
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`check-exact-versions: ${manifests.length} маніфестів ок`);
