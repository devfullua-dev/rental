// Точка входу процесу-воркера.
import { systemClock } from "./clock/clock.ts";
import { loadWorkerConfig } from "./config/env.ts";
import { createWorkerApp } from "./worker.ts";

const app = createWorkerApp({ config: loadWorkerConfig(), clock: systemClock });
await app.start();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void app.stop().then(() => process.exit(0)));
}
