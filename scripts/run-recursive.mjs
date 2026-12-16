// Запускає скрипт у всіх пакетах робочого простору (`pnpm -r run <script>`) без глобального pnpm у PATH.
import { spawnSync } from "node:child_process";

const script = process.argv[2];
const execPath = process.env.npm_execpath;
if (!script || !execPath) {
  console.error("використання: pnpm <script>, що викликає run-recursive.mjs <назва>");
  process.exit(1);
}
const [cmd, prefix] = /\.(c?js|mjs)$/.test(execPath) ? [process.execPath, [execPath]] : [execPath, []];
const { status } = spawnSync(cmd, [...prefix, "-r", "run", script], { stdio: "inherit" });
process.exit(status ?? 1);
