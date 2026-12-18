// Помилки API — лише з каталогу contracts у форматі application/problem+json.
import { type FieldError, type MissingPart, PROBLEM_CONTENT_TYPE, type ProblemSlug, makeProblem } from "@rental/contracts";
import { FlowError, safeErrorFields } from "@rental/db";
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Inject, Logger } from "@nestjs/common";
import type { Request, Response } from "express";
import { requestIdOf } from "./request-context.ts";

export class ProblemException extends Error {
  readonly slug: ProblemSlug;
  readonly fieldErrors: FieldError[] | undefined;
  readonly missing: MissingPart[] | undefined;
  constructor(slug: ProblemSlug, extras: { fieldErrors?: FieldError[]; missing?: MissingPart[] } = {}) {
    super(slug);
    this.slug = slug;
    this.fieldErrors = extras.fieldErrors;
    this.missing = extras.missing;
  }
}

const slugOfHttp = (status: number): ProblemSlug => {
  if (status === 404) return "not-found";
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  // Тіло понад ліміт парсера (100 КБ): окремий тип, а не «помилка валідації» з неправдивим статусом 400.
  if (status === 413) return "payload-too-large";
  if (status >= 400 && status < 500) return "validation-failed";
  return "internal";
};

@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(@Inject(Logger) private readonly logger: Logger) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const requestId = requestIdOf(req);
    let slug: ProblemSlug;
    let extras: { fieldErrors?: FieldError[]; missing?: MissingPart[] } = {};
    if (error instanceof ProblemException) {
      slug = error.slug;
      extras = { ...(error.fieldErrors && { fieldErrors: error.fieldErrors }), ...(error.missing && { missing: error.missing }) };
    } else if (error instanceof FlowError) {
      slug = error.slug;
      if (error.missing) extras = { missing: error.missing };
    } else if (error instanceof HttpException) {
      slug = slugOfHttp(error.getStatus());
    } else {
      slug = "internal";
      this.logger.error({ err: safeErrorFields(error) }, "unhandled error");
    }
    const problem = makeProblem(slug, requestId, { ...extras, instance: req.originalUrl.split("?")[0]! });
    res.status(problem.status).type(PROBLEM_CONTENT_TYPE).send(JSON.stringify(problem));
  }
}
