// Запуск потоку з контекстом запиту (час сервера, requestId) і постановка ефектів після коміту.
import { type Db, type Effects, type FlowContext } from "@rental/db";
import { Inject, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { Clock } from "./clock/clock.ts";
import { requestIdOf } from "./http/request-context.ts";
import { JobQueueService } from "./jobs/job-queue.service.ts";
import { CLOCK, DB, ID_GENERATOR } from "./tokens.ts";

@Injectable()
export class FlowRunner {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ID_GENERATOR) private readonly newId: () => string,
    @Inject(JobQueueService) private readonly jobs: JobQueueService,
  ) {}

  context(req: Request): FlowContext {
    return { db: this.db, now: this.clock.now(), requestId: requestIdOf(req), newId: this.newId };
  }

  async run<T extends { effects: Effects }>(req: Request, flow: (ctx: FlowContext) => Promise<T>): Promise<T> {
    const result = await flow(this.context(req));
    await this.jobs.dispatch(result.effects, requestIdOf(req));
    return result;
  }
}
