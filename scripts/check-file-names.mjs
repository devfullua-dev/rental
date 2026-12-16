// ТЗ: «Файлы — kebab-case» і фіксована структура репозиторію (інших пакетів і застосунків немає).
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { basename } from "node:path";

const errors = [];
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);

// Імена, які диктують інструменти (Next.js, Docker, git, ADR тощо).
const ALLOWED = new Set(["README.md", "Dockerfile", "CLAUDE.md"]);
const KEBAB = /^\.?[a-z0-9]+(?:[-.][a-z0-9]+)*$/;
const NEXT_SEGMENT = /^(\[{1,2}(\.\.\.)?[a-z0-9-]+\]{1,2}|\([a-z0-9-]+\)|@[a-z0-9-]+|_[a-z0-9-]+)$/;

for (const file of files) {
  const parts = file.split("/");
  for (const [i, part] of parts.entries()) {
    const isLast = i === parts.length - 1;
    if (isLast && ALLOWED.has(part)) continue;
    if (/^\d{4}-[a-z0-9-]+\.md$/.test(part)) continue; // ADR: NNNN-назва.md
    if (/^\d{4}_[a-z0-9_-]+\.sql$/.test(part)) continue; // назви міграцій drizzle-kit
    if (/^(\d{4}_snapshot|_journal)\.json$/.test(part)) continue; // метадані drizzle-kit
    const name = isLast && !/^\.[^.]+$/.test(part) ? part.replace(/(\.d)?\.[a-z0-9]+$/i, "") : part;
    if (KEBAB.test(name) || NEXT_SEGMENT.test(name)) continue;
    errors.push(`${file}: «${part}» не в kebab-case`);
    break;
  }
}

const expect = (dir, allowed) => {
  const actual = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const d of actual) if (!allowed.includes(d)) errors.push(`${dir}/${d}: зайвий пакет (дозволено: ${allowed.join(", ")})`);
  for (const d of allowed) if (!actual.includes(d)) errors.push(`${dir}/${d}: відсутній`);
};
expect("apps", ["web", "api", "worker"]);
expect("packages", ["contracts", "domain", "db"]);

if (errors.length) {
  console.error(errors.map((e) => basename(e) && e).join("\n"));
  process.exit(1);
}
console.log(`check-file-names: ${files.length} файлів ок`);
