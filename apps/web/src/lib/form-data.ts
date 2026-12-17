// FormData ↔ об'єкт для схем Zod. Одна функція для браузера (миттєва перевірка) і Server Action.
import { type FieldErrorCode, toFieldErrors } from "@rental/contracts";
import type { z } from "zod";

/** Сегменти імені поля, що ведуть до прототипу об'єкта. */
const UNSAFE_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);

/**
 * Поля з крапками (`contact.email`) стають вкладеними об'єктами; порожні рядки — відсутні значення.
 * Ім'я поля задає клієнт, тож поле з сегментом `__proto__`/`prototype`/`constructor` чи порожнім сегментом
 * відкидається (регресія: `__proto__.x` записував властивість у Object.prototype серверного процесу),
 * а вкладеність будується лише у власних властивостях.
 */
export const formToObject = (fd: FormData): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, raw] of fd.entries()) {
    if (key.startsWith("$ACTION") || typeof raw !== "string") continue;
    const parts = key.split(".");
    if (parts.some((p) => p === "" || UNSAFE_SEGMENTS.has(p))) continue;
    const value = raw.trim() === "" ? undefined : raw;
    let node = out;
    for (const part of parts.slice(0, -1)) {
      const next = Object.hasOwn(node, part) ? node[part] : undefined;
      if (typeof next === "object" && next !== null) {
        node = next as Record<string, unknown>;
      } else {
        const created: Record<string, unknown> = {};
        node[part] = created;
        node = created;
      }
    }
    node[parts.at(-1)!] = value;
  }
  return out;
};

/** Значення форми для повторного показу (зокрема без JavaScript). */
export const formValues = (fd: FormData): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, raw] of fd.entries()) if (!key.startsWith("$ACTION") && typeof raw === "string") out[key] = raw;
  return out;
};

export type FieldErrorMap = Record<string, FieldErrorCode>;

export const fieldErrorMap = (error: z.ZodError): FieldErrorMap =>
  Object.fromEntries(toFieldErrors(error).map((e) => [e.path, e.code]));

/** Форма броні несе й ключ запису в чергу; схема броні (strict) його не приймає. */
export const withoutWaitlistKey = ({ waitlistKey: _w, ...rest }: Record<string, unknown>): Record<string, unknown> => rest;

/** Поля лише форми броні (ключ черги, кнопка-намір); у запит API вони не йдуть. */
export const withoutFormOnlyFields = ({ waitlistKey: _w, intent: _i, ...rest }: Record<string, unknown>): Record<string, unknown> => rest;
