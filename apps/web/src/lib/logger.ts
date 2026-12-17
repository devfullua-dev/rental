import "server-only";
// Логи web — pino, JSON, як в api і worker. requestId — у кожному рядку: з заголовка, який ставить proxy.ts.
// Персональних даних немає: шлях маршруту — шаблон контракту (`/bookings/{id}`), без query string і тіла.
import { type Logger, pino } from "pino";
import { webConfig } from "./config.ts";

let root: Logger | undefined;

const rootLogger = (): Logger => {
  root ??= pino({ level: webConfig().LOG_LEVEL, base: { service: "web" } });
  return root;
};

/** Логер з requestId поточного запиту до web. */
export const requestLogger = (requestId: string): Logger => rootLogger().child({ requestId });
