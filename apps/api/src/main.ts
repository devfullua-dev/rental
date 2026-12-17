// Точка входу процесу api.
import { systemClock } from "./clock/clock.ts";
import { createApp } from "./bootstrap.ts";
import { loadApiConfig } from "./config/env.ts";

const config = loadApiConfig();
const app = await createApp({ config, clock: systemClock });
await app.listen(config.PORT, "0.0.0.0");
