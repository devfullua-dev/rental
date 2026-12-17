// Прив'язка контролерів до реєстру маршрутів contracts: шлях, валідація входу й виходу.
import { type RouteDef, toFieldErrors } from "@rental/contracts";
import type { Request } from "express";
import type { z } from "zod";
import { ProblemException } from "./problem.ts";

/** `/models/{id}` → `/models/:id` для декораторів Nest. */
export const nestPath = (route: RouteDef): string => route.path.replace(/\{(\w+)\}/g, ":$1");

type Infer<T> = T extends z.ZodType ? z.infer<T> : undefined;

export interface ParsedInput<R extends RouteDef> {
  params: Infer<R["params"]>;
  query: Infer<R["query"]>;
  body: Infer<R["body"]>;
}

const parsePart = (schema: z.ZodType | undefined, value: unknown, prefix: string) => {
  if (!schema) return undefined;
  const r = schema.safeParse(value ?? {});
  if (!r.success) {
    throw new ProblemException("validation-failed", {
      fieldErrors: toFieldErrors(r.error).map((e) => ({ ...e, path: prefix ? `${prefix}${e.path ? `.${e.path}` : ""}` : e.path })),
    });
  }
  return r.data;
};

/** Та сама схема Zod, що й у браузері та Server Action. */
export const parseInput = <R extends RouteDef>(route: R, req: Request): ParsedInput<R> => ({
  params: parsePart(route.params, req.params, "") as Infer<R["params"]>,
  query: parsePart(route.query, req.query, "") as Infer<R["query"]>,
  body: parsePart(route.body, req.body, "") as Infer<R["body"]>,
});

/** Відповідь перевіряється схемою контракту: API не може повернути те, чого немає в contracts. */
export const output = <R extends RouteDef>(route: R, data: Infer<R["response"]>): Infer<R["response"]> =>
  (route.response ? route.response.parse(data) : undefined) as Infer<R["response"]>;
