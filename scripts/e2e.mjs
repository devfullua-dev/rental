// `pnpm e2e`: e2e на Playwright проти `docker compose up` (ТЗ). Окремий проєкт compose «rental-e2e»:
// щоразу з чистого стану (down -v → свіжі томи, паролі, міграції й сід), стек розробника «rental» не зачіпається.
// Прапорці: --keep — не зупиняти стек після прогону (для дебагу); решта аргументів іде в `playwright test`.
import { spawnSync } from "node:child_process";

const PROJECT = "rental-e2e";
const PORT = process.env.E2E_PORT ?? "8089";
const BASE_URL = `http://localhost:${PORT}`;
const args = process.argv.slice(2);
const keep = args.includes("--keep");
const playwrightArgs = args.filter((a) => a !== "--keep");

const compose = ["compose", "-p", PROJECT, "-f", "docker-compose.yml", "-f", "docker-compose.e2e.yml"];
const env = { ...process.env, HTTP_PORT: PORT };

const run = (cmd, cmdArgs, extraEnv = {}) => {
  console.log(`\n▶ ${cmd} ${cmdArgs.join(" ")}`);
  return spawnSync(cmd, cmdArgs, { stdio: "inherit", env: { ...env, ...extraEnv } }).status ?? 1;
};

const down = () => run("docker", [...compose, "down", "-v", "--remove-orphans"]);

if (down() !== 0) process.exit(1);
let status = run("docker", [...compose, "up", "--build", "--detach", "--wait", "--wait-timeout", "900"]);
if (status !== 0) {
  console.error("✖ e2e: стек не піднявся — логи сервісів нижче");
  run("docker", [...compose, "logs", "--tail", "80"]);
} else {
  const execPath = process.env.npm_execpath;
  const [cmd, prefix] = execPath && /\.(c?js|mjs)$/.test(execPath) ? [process.execPath, [execPath]] : [execPath ?? "pnpm", []];
  status = run(cmd, [...prefix, "--filter", "@rental/web", "exec", "playwright", "test", ...playwrightArgs], { E2E_BASE_URL: BASE_URL });
}

if (keep) console.log(`\nСтек залишено: ${BASE_URL} (зупинити: docker ${compose.join(" ")} down -v)`);
else down();
process.exit(status);
