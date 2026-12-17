"use client";
// Миттєва перевірка полів у браузері тією ж схемою Zod, що й у Server Action та API.
import { useState } from "react";
import type { z } from "zod";
import { type FieldErrorMap, fieldErrorMap, formToObject } from "../lib/form-data.ts";

export const useInstantValidation = (schema: z.ZodType, prepare: (raw: Record<string, unknown>) => unknown = (r) => r) => {
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<FieldErrorMap>({});
  const onChange = (event: React.FormEvent<HTMLFormElement>) => {
    const target = event.target as HTMLInputElement;
    const next = new Set(touched).add(target.name);
    setTouched(next);
    const result = schema.safeParse(prepare(formToObject(new FormData(event.currentTarget))));
    const all = result.success ? {} : fieldErrorMap(result.error);
    setErrors(Object.fromEntries(Object.entries(all).filter(([path]) => next.has(path))));
  };
  return { clientErrors: errors, onChange };
};
