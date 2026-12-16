// Запускає node-скрипт у вказаному пакеті: `node scripts/run-in.mjs <dir> <script> [...args]`.
import { spawnSync } from "node:child_process";

const [dir, script, ...args] = process.argv.slice(2);
if (!dir || !script) {
  console.error("використання: run-in.mjs <dir> <script> [...args]");
  process.exit(1);
}
const { status } = spawnSync(process.execPath, [script, ...args], { cwd: dir, stdio: "inherit" });
process.exit(status ?? 1);
