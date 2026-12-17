// Корінь застосунку api. Залежності (конфіг, годинник, потік логів) передаються явно — тести підставляють свої.
import { createBullConnection, createCacheStore, createDb, createRedis, type DbHandle } from "@rental/db";
import { type DynamicModule, Inject, Logger, Module, type OnApplicationShutdown } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { LoggerModule } from "nestjs-pino";
import { randomUUID } from "node:crypto";
import type { DestinationStream } from "pino";
import { SessionService } from "./auth/session.service.ts";
import { CatalogCache } from "./catalog-cache.service.ts";
import type { Clock } from "./clock/clock.ts";
import type { ApiConfig } from "./config/env.ts";
import { ClientController } from "./controllers/client.controller.ts";
import { DeskController } from "./controllers/desk.controller.ts";
import { PublicController } from "./controllers/public.controller.ts";
import { FlowRunner } from "./flow-runner.service.ts";
import { ProblemFilter } from "./http/problem.ts";
import { currentRequestId, requestIdOf } from "./http/request-context.ts";
import { JobQueueService, type QueueHandle, createQueue } from "./jobs/job-queue.service.ts";
import { CACHE, CLOCK, CONFIG, DB, ID_GENERATOR, QUEUE, REDIS } from "./tokens.ts";

export interface AppDeps {
  config: ApiConfig;
  clock: Clock;
  /** Куди писати JSON-логи; за замовчуванням — stdout. */
  logStream?: DestinationStream;
}

const DB_HANDLE = Symbol("DB_HANDLE");

class Lifecycle implements OnApplicationShutdown {
  constructor(
    @Inject(DB_HANDLE) private readonly db: DbHandle,
    @Inject(REDIS) private readonly redis: ReturnType<typeof createRedis>,
    @Inject(QUEUE) private readonly queue: QueueHandle,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
    this.queue.connection.disconnect();
    await this.db.close();
  }
}

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    const pinoHttp = {
      level: deps.config.LOG_LEVEL,
      // Без hostname і pid: лише назва сервісу.
      base: { service: "api" },
      // requestId — у кожному рядку логу (і поза HTTP-запитами: «system»).
      mixin: () => ({ requestId: currentRequestId() }),
      genReqId: (req: Parameters<typeof requestIdOf>[0]) => requestIdOf(req),
      // Персональних даних і секретів у логах немає.
      redact: { paths: ["req.headers.cookie", "res.headers[\"set-cookie\"]", "req.headers.authorization"], remove: true },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url.split("?")[0] }),
      },
    };
    return {
      module: AppModule,
      imports: [LoggerModule.forRoot({ pinoHttp: deps.logStream ? [pinoHttp, deps.logStream] : pinoHttp })],
      controllers: [PublicController, ClientController, DeskController],
      providers: [
        { provide: CONFIG, useValue: deps.config },
        { provide: CLOCK, useValue: deps.clock },
        { provide: ID_GENERATOR, useValue: randomUUID },
        { provide: DB_HANDLE, useFactory: () => createDb({ url: deps.config.DATABASE_URL, maxConnections: deps.config.DB_POOL_SIZE }) },
        { provide: DB, inject: [DB_HANDLE], useFactory: (h: DbHandle) => h.db },
        { provide: REDIS, useFactory: () => createRedis(deps.config.REDIS_URL).on("error", () => undefined) },
        { provide: CACHE, inject: [REDIS], useFactory: (redis: ReturnType<typeof createRedis>) => createCacheStore(redis, new Logger("Cache")) },
        { provide: QUEUE, useFactory: () => createQueue(createBullConnection(deps.config.REDIS_URL).on("error", () => undefined)) },
        { provide: Logger, useValue: new Logger("Api") },
        { provide: APP_FILTER, useClass: ProblemFilter },
        SessionService, JobQueueService, FlowRunner, CatalogCache, Lifecycle,
      ],
    };
  }
}
