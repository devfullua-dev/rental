// Перетворення помилок Zod у коди полів. Одна логіка для браузера, Server Action і API.
import { z } from "zod";
import { FieldErrorCode } from "./primitives.ts";

export const FieldError = z.object({ path: z.string(), code: FieldErrorCode }).strict();
export type FieldError = z.infer<typeof FieldError>;

const fromIssue = (issue: z.core.$ZodIssue): FieldErrorCode => {
  switch (issue.code) {
    case "invalid_type":
      return issue.input === undefined || issue.input === "" ? "required" : "invalid";
    case "too_small":
      if (issue.origin === "string" && issue.minimum === 1) return "required";
      return issue.origin === "string" ? "too-short" : "too-small";
    case "too_big":
      return issue.origin === "string" ? "too-long" : "too-big";
    case "custom": {
      const parsed = FieldErrorCode.safeParse(issue.message);
      return parsed.success ? parsed.data : "invalid";
    }
    default:
      return "invalid";
  }
};

/** Перша помилка для кожного поля, шлях через крапку: `contact.email`. */
export const toFieldErrors = (error: z.ZodError): FieldError[] => {
  const seen = new Map<string, FieldError>();
  for (const issue of error.issues) {
    const path = issue.path.map(String).join(".");
    if (!seen.has(path)) seen.set(path, { path, code: fromIssue(issue) });
  }
  return [...seen.values()];
};
