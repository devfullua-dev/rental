// Точка входу: міграції, потім сід. Запускається одноразовим сервісом у docker compose.
import { createDb, runMigrations } from "./client.ts";
import { systemNow } from "./clock.ts";
import { loadDbCliConfig } from "./config.ts";
import { runSeed } from "./seed/run-seed.ts";

const config = loadDbCliConfig();
const handle = createDb({ url: config.DATABASE_URL, maxConnections: 4 });
try {
  await runMigrations(handle.db);
  const report = await runSeed(handle.db, config.SEED_ANCHOR ? new Date(config.SEED_ANCHOR) : systemNow(), config.SEED_MODE);
  process.stdout.write(`${JSON.stringify({ level: "info", msg: "db setup done", seed: report })}\n`);
} finally {
  await handle.close();
}
