// Хеш тіла запиту для ідемпотентності: той самий ключ з іншими даними — idempotency-conflict.
import { createHash } from "node:crypto";

/** Канонічний JSON: ключі об'єктів відсортовано, тож порядок полів у запиті не змінює хеш. */
const stable = (v: unknown): string =>
  v && typeof v === "object" && !Array.isArray(v)
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`
    : JSON.stringify(v);

export const requestHash = (body: unknown): string => createHash("sha256").update(stable(body)).digest("hex");
