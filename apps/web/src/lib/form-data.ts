// FormData ↔ об'єкт для схем Zod. Одна функція для браузера (миттєва перевірка) і Server Action.
import { type FieldErrorCode, toFieldErrors } from "@rental/contracts";
import type { z } from "zod";

/** Поля з крапками (`contact.email`) стають вкладеними об'єктами; порожні рядки — відсутні значення. */
export const formToObject = (fd: FormData): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, raw] of fd.entries()) {
    if (key.startsWith("$ACTION") || typeof raw !== "string") continue;
    const value = raw.trim() === "" ? undefined : raw;
    const parts = key.split(".");
    let node = out;
    for (const part of parts.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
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
