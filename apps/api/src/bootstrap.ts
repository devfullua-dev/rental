// Створення застосунку: спільне для main і тестів.
import "reflect-metadata";
import { type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Logger } from "nestjs-pino";
import { type AppDeps, AppModule } from "./app.module.ts";
import { requestContext } from "./http/request-context.ts";

export const createApp = async (deps: AppDeps): Promise<INestApplication> => {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(deps), { bufferLogs: true });
  app.useLogger(app.get(Logger));
  // requestId — до логера й контролерів.
  app.use(requestContext);
  app.set("trust proxy", deps.config.TRUST_PROXY);
  app.disable("x-powered-by");
  app.enableShutdownHooks();
  return app;
};
