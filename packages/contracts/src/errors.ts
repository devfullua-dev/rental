// Каталог помилок API у форматі application/problem+json (RFC 9457).
// `type` — лише з цього каталогу; web показує повідомлення за `type`.
import { z } from "zod";
import { FieldError } from "./field-errors.ts";
import { Id } from "./primitives.ts";

export const PROBLEM_CONTENT_TYPE = "application/problem+json";

export const PROBLEMS = {
  "validation-failed": { status: 400, title: "Request validation failed" },
  unauthenticated: { status: 401, title: "Authentication required" },
  forbidden: { status: 403, title: "Action not allowed" },
  "not-found": { status: 404, title: "Resource not found" },
  "unit-unavailable": { status: 409, title: "Not enough free units for the interval" },
  "invalid-transition": { status: 409, title: "Booking status does not allow this action" },
  "idempotency-conflict": { status: 409, title: "Idempotency key reused with a different request" },
  "already-on-waitlist": { status: 409, title: "Already on the waitlist for this interval" },
  "offer-expired": { status: 410, title: "Waitlist offer has expired" },
  "booking-in-past": { status: 422, title: "Interval must start in the future" },
  "unit-in-repair": { status: 409, title: "Unit is already in repair" },
  "issue-too-early": { status: 409, title: "Booking cannot be issued this long before its start" },
  "service-unavailable": { status: 503, title: "Service temporarily unavailable" },
  "payload-too-large": { status: 413, title: "Request body is too large" },
  internal: { status: 500, title: "Internal error" },
} as const satisfies Record<string, { status: number; title: string }>;

export type ProblemSlug = keyof typeof PROBLEMS;
export const ProblemSlug = z.enum(Object.keys(PROBLEMS) as [ProblemSlug, ...ProblemSlug[]]);

export const problemTypeUri = (slug: ProblemSlug) => `/problems/${slug}` as const;
export type ProblemTypeUri = ReturnType<typeof problemTypeUri>;
export const ProblemTypeUri = z.enum(ProblemSlug.options.map(problemTypeUri) as [ProblemTypeUri, ...ProblemTypeUri[]]);

export const slugFromProblemType = (type: ProblemTypeUri): ProblemSlug =>
  ProblemSlug.parse(type.slice("/problems/".length));

/** Нестача частини моделі чи комплекту на інтервал. */
export const MissingPart = z
  .object({ modelId: Id, required: z.int().positive(), available: z.int().nonnegative() })
  .strict();
export type MissingPart = z.infer<typeof MissingPart>;

export const ProblemDetails = z
  .object({
    type: ProblemTypeUri,
    title: z.string(),
    status: z.int().min(400).max(599),
    detail: z.string().optional(),
    instance: z.string().optional(),
    requestId: z.string(),
    fieldErrors: z.array(FieldError).optional(),
    missing: z.array(MissingPart).optional(),
  })
  .strict();
export type ProblemDetails = z.infer<typeof ProblemDetails>;

type ProblemExtras = Pick<ProblemDetails, "detail" | "instance" | "fieldErrors" | "missing">;

/** Будує problem+json тільки з каталогу: статус і заголовок не можна підмінити. */
export const makeProblem = (slug: ProblemSlug, requestId: string, extras: Partial<ProblemExtras> = {}): ProblemDetails => {
  const { status, title } = PROBLEMS[slug];
  const out: ProblemDetails = { type: problemTypeUri(slug), title, status, requestId };
  for (const key of ["detail", "instance", "fieldErrors", "missing"] as const) {
    if (extras[key] !== undefined) Object.assign(out, { [key]: extras[key] });
  }
  return ProblemDetails.parse(out);
};
