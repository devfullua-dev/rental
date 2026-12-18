import "server-only";
// Клієнт API для Server Components і Server Actions. Типи й валідація — лише з contracts.
// requestId із запиту до web передається в API; cookie сесії — теж.
import { ProblemDetails, REQUEST_ID_HEADER, type RouteDef, SESSION_COOKIE, makeProblem } from "@rental/contracts";
import { randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import type { z } from "zod";
import { webConfig } from "./config.ts";
import { requestLogger } from "./logger.ts";

type Infer<T> = T extends z.ZodType ? z.input<T> : undefined;
type Output<R extends RouteDef> = R["response"] extends z.ZodType ? z.infer<R["response"]> : null;

export interface ApiInput<R extends RouteDef> {
  params?: Infer<R["params"]>;
  query?: Infer<R["query"]>;
  body?: Infer<R["body"]>;
}

export type ApiResult<T> =
  | { ok: true; data: T; setCookie: string[] }
  | { ok: false; problem: ProblemDetails };

const buildUrl = <R extends RouteDef>(route: R, input: ApiInput<R>): string => {
  const params = (input.params ?? {}) as Record<string, string>;
  const path = route.path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(params[name] ?? ""));
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries((input.query ?? {}) as Record<string, unknown>)) if (v !== undefined && v !== "") query.set(k, String(v));
  const qs = query.toString();
  return `${webConfig().API_URL}${path}${qs ? `?${qs}` : ""}`;
};

/** Скільки чекати API, щоб завислий запит не тримав форму вічно. */
const API_TIMEOUT_MS = 10_000;

const parseJson = (text: string): unknown => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return undefined;
  }
};

/**
 * Будь-яка відповідь стає результатом: мережевий збій, таймаут, HTML від проксі (502) чи відповідь,
 * що не відповідає контракту, — це явна помилка service-unavailable, а не виняток, що зносить форму.
 */
const call = async <R extends RouteDef>(route: R, input: ApiInput<R>, extraHeaders: Record<string, string>): Promise<ApiResult<Output<R>>> => {
  const requestId = extraHeaders[REQUEST_ID_HEADER] ?? "web";
  // Шаблон шляху з контракту, без значень параметрів і query: персональних даних у лозі немає.
  const log = requestLogger(requestId).child({ method: route.method.toUpperCase(), route: route.path });
  const unavailable = (reason: string, status?: number): ApiResult<Output<R>> => {
    log.error({ reason, ...(status !== undefined && { status }) }, "api unavailable");
    return { ok: false, problem: makeProblem("service-unavailable", requestId) };
  };
  let res: Response;
  try {
    res = await fetch(buildUrl(route, input), {
      method: route.method.toUpperCase(),
      headers: { accept: "application/json", ...(input.body !== undefined && { "content-type": "application/json" }), ...extraHeaders },
      ...(input.body !== undefined && { body: JSON.stringify(input.body) }),
      cache: "no-store",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
  } catch (err) {
    return unavailable(err instanceof Error ? err.name : "fetch-failed");
  }
  const json = parseJson(await res.text().catch(() => ""));
  if (!res.ok) {
    const problem = ProblemDetails.safeParse(json);
    if (!problem.success) return unavailable("not-problem-json", res.status);
    log.info({ status: res.status, problem: problem.data.type }, "api call");
    return { ok: false, problem: problem.data };
  }
  const data = route.response ? route.response.safeParse(json) : { success: true as const, data: null };
  if (!data.success) return unavailable("contract-mismatch", res.status);
  log.info({ status: res.status }, "api call");
  return { ok: true, data: data.data as Output<R>, setCookie: res.headers.getSetCookie() };
};

/** Запит від імені користувача: cookie сесії й requestId поточного запиту. */
export const api = async <R extends RouteDef>(route: R, input: ApiInput<R> = {}): Promise<ApiResult<Output<R>>> => {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const requestId = headerStore.get(REQUEST_ID_HEADER);
  return call(route, input, {
    ...(token && { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` }),
    ...(requestId && { [REQUEST_ID_HEADER]: requestId }),
  });
};

/**
 * Публічний запит без даних користувача — для кешованих (unstable_cache) функцій. Результат серіалізовний.
 * Кожне заповнення кешу має власний requestId (`web-cache-<uuid>`): рядки web і api одного заповнення
 * знаходяться разом (регресія: усі заповнення мали один id «web-cache» і не простежувались).
 */
export const cacheFillRequestId = (): string => `web-cache-${randomUUID()}`;

export const publicApiResult = async <R extends RouteDef>(route: R, input: ApiInput<R> = {}): Promise<{ ok: true; data: Output<R> } | { ok: false; status: number }> => {
  const r = await call(route, input, { [REQUEST_ID_HEADER]: cacheFillRequestId() });
  return r.ok ? { ok: true, data: r.data } : { ok: false, status: r.problem.status };
};

export const publicApi = async <R extends RouteDef>(route: R, input: ApiInput<R> = {}): Promise<Output<R>> => {
  const r = await publicApiResult(route, input);
  if (!r.ok) throw new Error(`API ${route.path}: ${r.status}`);
  return r.data;
};
