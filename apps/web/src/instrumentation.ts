// Next викликає register() один раз при старті сервера: невалідна конфігурація зупиняє процес одразу
// з кодом 1, а не на першому запиті користувача. Без явного exit Next лише логує помилку й лишається жити без сервера.
import { webConfig } from "./lib/config.ts";

export const register = (): void => {
  try {
    webConfig();
  } catch (err) {
    process.stderr.write(`${JSON.stringify({ level: "fatal", msg: err instanceof Error ? err.message : String(err) })}\n`);
    process.exit(1);
  }
};
