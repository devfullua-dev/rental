// `pnpm verify`: послідовно запускає всі перевірки ТЗ і падає на першій помилці.
// pnpm викликається через npm_execpath, щоб працювати і без глобального `pnpm` у PATH.
import { spawnSync } from "node:child_process";

const STEPS = ["typecheck", "lint", "check:versions", "check:files", "check:openapi", "check:migrations", "test"];
const execPath = process.env.npm_execpath;
if (!execPath) {
  console.error("verify: запускайте через `pnpm verify`");
  process.exit(1);
}
const [cmd, prefix] = /\.(c?js|mjs)$/.test(execPath) ? [process.execPath, [execPath]] : [execPath, []];

for (const step of STEPS) {
  console.log(`\n▶ ${step}`);
  const { status } = spawnSync(cmd, [...prefix, "run", step], { stdio: "inherit" });
  if (status !== 0) {
    console.error(`✖ verify: крок «${step}» не пройшов`);
    process.exit(status ?? 1);
  }
}
console.log("\n✔ verify: усі перевірки пройдено");
